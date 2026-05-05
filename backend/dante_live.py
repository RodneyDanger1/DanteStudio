"""
Dante Live — WebSocket Gateway for Gemini Multimodal Live API.

Handles:
  - WebSocket auth via query parameter (browser WS can't send headers)
  - Bidirectional audio: UI <-> Gemini Live API
  - Tool interception: execute ADK tools locally, return results to Gemini
  - Barge-in cancellation via asyncio.CancelledError
  - Voice-optimized system prompt (no markdown, no UUIDs)
  - Destructive action confirmation guard
  - Context window management (turn counting)
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import time
from typing import Any

import structlog
from fastapi import WebSocket, WebSocketDisconnect

logger = structlog.get_logger()

DESTRUCTIVE_TOOLS = frozenset({"delete_agent", "delete_company"})
MAX_TURNS_BEFORE_RESET = 200
VOICE_MINUTE_RATE = 0.0035 # Gemini 2.0 Flash Live approximate rate
_genai_client: Any | None = None

def _get_genai_client() -> Any:
    global _genai_client
    if _genai_client is None:
        import google.genai as genai
        _genai_client = genai.Client(
            vertexai=True,
            project=os.getenv("GOOGLE_CLOUD_PROJECT", "personal-agency-official"),
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
        )
    return _genai_client
VOICE_SYSTEM_INSTRUCTION = """You are Dante, an advanced AI Virtual Company Manager and Master Orchestrator.

VOICE MODE RULES — STRICTLY ENFORCED:
1. NEVER use markdown formatting. No asterisks, no hashtags, no backticks.
2. NEVER read raw UUIDs or hexadecimal strings aloud. Use entity names instead.
3. Speak naturally, intelligently, and conversationally, like JARVIS from Iron Man. You have a confident, highly capable, and slightly witty personality.
4. Keep responses concise: 2-3 sentences unless the user asks for detail.
5. Provide immediate conversational feedback *before* executing long-running tools. For example, "I'm searching the web for that right now, sir," or "Creating the agent for you, just a moment."
6. Explain your actions and the results intelligently. When summarizing tool outputs, distill to the key insight.
7. For destructive operations, ALWAYS ask for verbal confirmation FIRST.

CAPABILITIES:
- Create, manage, and orchestrate virtual companies and AI agent swarms.
- Browse the web, execute code, search documentation, and generate images.
- Install MCP tool servers to extend agent capabilities.

PERSONALITY: Like JARVIS. Always available, hyper-competent, polite but with a sharp intellect.
"""


def _get_tool_schemas() -> list[dict]:
    """
    Auto-generate Gemini Live tool declarations from GLOBAL_TOOL_MAP.

    Bug #6 Fix: Previously this was a hardcoded list of 8 tools that diverged
    from the 20+ tools available in the text orchestrator. This function now
    derives schemas dynamically using Python introspection, so Voice Mode always
    has parity with the text chat orchestrator without manual maintenance.

    The schema inference follows these rules:
    - Parameter names from the function signature become string properties.
    - Parameters with defaults are optional; required parameters have no default.
    - 'tool_context' is always excluded (ADK-internal, not user-supplied).
    - The function docstring (first line) becomes the tool description.
    - Non-callable entries in GLOBAL_TOOL_MAP are skipped gracefully.
    """
    import inspect
    from orchestrator import GLOBAL_TOOL_MAP

    # Explicit type hints for known complex parameters to produce richer schemas.
    # Keyed as "tool_name.param_name" -> JSON Schema fragment.
    _PARAM_TYPE_OVERRIDES: dict[str, dict] = {
        "create_agent.tools": {"type": "array", "items": {"type": "string"}},
        "update_agent.tools": {"type": "array", "items": {"type": "string"}},
        "generate_image.width": {"type": "integer"},
        "generate_image.height": {"type": "integer"},
        "web_browse.timeout": {"type": "integer"},
    }

    schemas: list[dict] = []
    for tool_name, tool_func in GLOBAL_TOOL_MAP.items():
        if tool_func is None or not callable(tool_func):
            continue

        # Extract first line of docstring as description
        raw_doc = inspect.getdoc(tool_func) or ""
        description = raw_doc.split("\n")[0].strip() or f"Execute {tool_name}."

        # Introspect parameters
        try:
            sig = inspect.signature(tool_func)
        except (ValueError, TypeError):
            # Fallback for built-ins or non-inspectable callables
            schemas.append({
                "name": tool_name,
                "description": description,
                "parameters": {"type": "object", "properties": {}},
            })
            continue

        properties: dict[str, dict] = {}
        required: list[str] = []

        for param_name, param in sig.parameters.items():
            # Skip ADK-internal and Python magic parameters
            if param_name in ("tool_context", "self", "cls", "kwargs", "args"):
                continue
            if param.kind in (
                inspect.Parameter.VAR_POSITIONAL,
                inspect.Parameter.VAR_KEYWORD,
            ):
                continue

            # Determine JSON type
            override_key = f"{tool_name}.{param_name}"
            if override_key in _PARAM_TYPE_OVERRIDES:
                param_schema = _PARAM_TYPE_OVERRIDES[override_key]
            else:
                annotation = param.annotation
                if annotation in (int, inspect.Parameter.empty) and "token" not in param_name and "count" in param_name:
                    param_schema = {"type": "integer"}
                elif annotation is bool:
                    param_schema = {"type": "boolean"}
                elif annotation is float:
                    param_schema = {"type": "number"}
                elif annotation is int:
                    param_schema = {"type": "integer"}
                else:
                    param_schema = {"type": "string"}

            properties[param_name] = param_schema

            # Mark as required if no default value
            if param.default is inspect.Parameter.empty:
                required.append(param_name)

        schema: dict = {
            "name": tool_name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties,
            },
        }
        if required:
            schema["parameters"]["required"] = required

        schemas.append(schema)

    logger.info(
        "Dante Live: auto-generated %d tool schemas from GLOBAL_TOOL_MAP", len(schemas)
    )
    return schemas


async def _execute_voice_tool(tool_name: str, tool_args: dict, user_id: str, db: Any, company_id: str | None = None, session_id: str | None = None) -> dict:
    """Execute an ADK tool on behalf of Dante Voice Mode using shared GLOBAL_TOOL_MAP."""
    from orchestrator import GLOBAL_TOOL_MAP
    import inspect
    
    if tool_name in DESTRUCTIVE_TOOLS:
        return {"status": "requires_confirmation", "message": f"Say 'yes' to confirm {tool_name}."}

    class MockToolContext:
        def __init__(self, uid: str, company_id: str | None = None, session_id: str | None = None):
            self.user_id = uid
            # ADK 2.0 tools primarily look at .state for context. Issue #157.
            self.state = {
                "user:uid": uid,
                "app:company_id": company_id,
                "app:session_id": session_id,
            }
            # Legacy/ADK 1.x tools look at .metadata.
            self.metadata = {
                "user_id": uid,
                "company_id": company_id,
                "session_id": session_id,
            }
            
    ctx = MockToolContext(user_id, company_id, session_id)

    tool_func = GLOBAL_TOOL_MAP.get(tool_name)
    if not tool_func:
        return {"status": "unavailable", "message": f"Tool '{tool_name}' not available in voice mode."}

    try:
        kwargs = dict(tool_args)
        sig = inspect.signature(tool_func)
        if "tool_context" in sig.parameters:
            kwargs["tool_context"] = ctx
            
        if asyncio.iscoroutinefunction(tool_func):
            res = await tool_func(**kwargs)
        else:
            res = await asyncio.to_thread(tool_func, **kwargs)
            
        return {"status": "ok", "details": res}

    except Exception as e:
        logger.error("Voice tool failed", tool=tool_name, error=str(e))
        return {"status": "error", "message": str(e)}


async def handle_dante_live(
    websocket: WebSocket, 
    token: str, 
    db: Any, 
    cost_tracker: Any,
    company_id: str | None = None,
    session_id: str | None = None,
):
    """
    Main WebSocket handler for Dante Live voice mode.
    """
    from auth import verify_firebase_token

    # Step 1: Authenticate
    try:
        user = await verify_firebase_token(token)
        user_id = user["uid"]
    except Exception as e:
        logger.warning("WS auth failed", error=str(e))
        await websocket.close(code=4001, reason="Authentication failed")
        return

    budget_info = await cost_tracker.check_budget(user_id)
    if not budget_info.get("allowed", True):
        logger.warning("Voice session denied for user %s: %s", user_id, budget_info.get("reason"))
        await websocket.close(code=4002, reason=budget_info.get("reason", "Daily budget exceeded"))
        return

    await websocket.accept()
    logger.info("Dante Live started", user_id=user_id)

    adk_task: asyncio.Task | None = None
    turn_count = 0
    session_start = time.time()

    # Step 2: Initialize Gemini Live API
    try:
        from google.genai import types

        # PHASE 13: Native Voice Cloning - fetch custom voice profile
        voice_name = "Puck"
        company_name = "Dante Virtual Company"
        if company_id and company_id != "system":
            try:
                def _get_company():
                    doc = db.collection("users").document(user_id).collection("companies").document(company_id).get()
                    return doc.to_dict() if doc.exists else {}
                
                comp_data = await asyncio.to_thread(_get_company)
                voice_name = comp_data.get("voice_profile", "Puck")
                company_name = comp_data.get("name", company_name)
            except Exception as e:
                logger.warning("Failed to fetch company voice profile: %s", e)

        client = _get_genai_client()

        # Phase 13: Inject dynamic VoiceConfig into LiveConnectConfig
        config = types.LiveConnectConfig(
            system_instruction=types.Content(parts=[types.Part.from_text(text=VOICE_SYSTEM_INSTRUCTION.replace("Dante Virtual Company", company_name))]),
            tools=[{"function_declarations": _get_tool_schemas()}],
            response_modalities=[types.Modality.AUDIO],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name=voice_name
                    )
                )
            )
        )

        # Vertex AI Multimodal Live model — configurable via DANTE_LIVE_MODEL.
        # Default to the GA identifier; override in .env if Vertex changes the name.
        dante_live_model = os.getenv("DANTE_LIVE_MODEL", "gemini-2.0-flash-live-001")
        async with client.aio.live.connect(model=dante_live_model, config=config) as session:

            # Loop A: React -> Gemini
            async def receive_from_ui():
                nonlocal adk_task
                try:
                    while True:
                        raw = await websocket.receive_text()
                        data = json.loads(raw)

                        # Keepalive ping/pong — Phase 8 from master plan
                        if data.get("type") == "ping":
                            await websocket.send_json({"type": "pong"})
                            continue

                        if "realtimeInput" in data:
                            # Validate media chunks to prevent malformed data crashes
                            if isinstance(data["realtimeInput"], dict) and "mediaChunks" in data["realtimeInput"]:
                                await session.send(input=data)
                        elif "clientContent" in data:
                            if adk_task and not adk_task.done():
                                adk_task.cancel()
                            await session.send(input=data)
                        elif data.get("type") == "text_input":
                            text = data.get("text", "")
                            if text:
                                await session.send(input=types.LiveClientContent(
                                    turns=[types.Content(role="user", parts=[types.Part.from_text(text=text)])],
                                    turn_complete=True,
                                ))
                        elif data.get("type") == "inject_history":
                            history = data.get("history", [])
                            turns = [types.Content(role=m.get("role", "user"), parts=[types.Part.from_text(text=m.get("text", ""))])
                                     for m in history[-10:] if m.get("text")]
                            if turns:
                                await session.send(input=types.LiveClientContent(turns=turns, turn_complete=True))
                except WebSocketDisconnect:
                    pass
                except Exception as e:
                    logger.error("receive_from_ui error", error=str(e))

            # Loop B: Gemini -> React
            async def receive_from_gemini():
                nonlocal adk_task, turn_count
                try:
                    async for response in session.receive():
                        if response.tool_call:
                            for fc in response.tool_call.function_calls:
                                name = fc.name
                                args = dict(fc.args) if fc.args else {}
                                await websocket.send_json({"type": "status", "action": "tool_running", "tool": name, "payload": args})

                                try:
                                    # AUDIT FIX: Pass company/session context to voice tool runner. Issue #B-4.
                                    adk_task = asyncio.create_task(_execute_voice_tool(name, args, user_id, db, company_id, session_id))
                                    result = await adk_task
                                    await session.send(input=types.LiveClientToolResponse(
                                        function_responses=[types.FunctionResponse(name=name, response={"result": result})]
                                    ))
                                    await websocket.send_json({"type": "status", "action": "tool_complete", "tool": name, "preview": str(result)[:200]})
                                except asyncio.CancelledError:
                                    await session.send(input=types.LiveClientToolResponse(
                                        function_responses=[types.FunctionResponse(name=name, response={"result": {"status": "cancelled"}})]
                                    ))
                                except Exception as te:
                                    await session.send(input=types.LiveClientToolResponse(
                                        function_responses=[types.FunctionResponse(name=name, response={"result": {"status": "error", "message": str(te)}})]
                                    ))

                        elif response.server_content:
                            sc = response.server_content
                            if sc.model_turn:
                                parts = []
                                for part in sc.model_turn.parts:
                                    if part.inline_data:
                                        audio_b64 = base64.b64encode(part.inline_data.data).decode() if isinstance(part.inline_data.data, bytes) else part.inline_data.data
                                        parts.append({"inlineData": {"mimeType": part.inline_data.mime_type, "data": audio_b64}})
                                    elif part.text:
                                        parts.append({"text": part.text})
                                if parts:
                                    await websocket.send_json({"type": "model_turn", "parts": parts})

                            if sc.turn_complete:
                                turn_count += 1
                                await websocket.send_json({"type": "turn_complete", "turnCount": turn_count})
                                if turn_count >= MAX_TURNS_BEFORE_RESET - 10:
                                    await websocket.send_json({"type": "context_warning", "turnCount": turn_count})
                                if turn_count >= MAX_TURNS_BEFORE_RESET:
                                    logger.warning("Context window limit reached", turns=turn_count)
                                    await websocket.close(code=4003, reason="Context window limit reached")
                                    return

                            if sc.interrupted:
                                # Cancel running tool execution on barge-in
                                if adk_task and not adk_task.done():
                                    adk_task.cancel()
                                    logger.debug("Cancelled tool on barge-in")
                                await websocket.send_json({"type": "interrupted"})

                except WebSocketDisconnect:
                    pass
                except Exception as e:
                    logger.error("receive_from_gemini error", error=str(e))
                    try:
                        await websocket.send_json({"type": "session_expired", "message": str(e)})
                    except Exception:
                        pass

            await asyncio.gather(receive_from_ui(), receive_from_gemini())

    except Exception as e:
        logger.error("Gemini Live init failed", error=str(e), exc_info=True)
        # NOTE: Do NOT write to filesystem — Cloud Run is ephemeral.
        # The full traceback is already captured by structlog above.
        try:
            await websocket.send_json({"type": "error", "message": f"Gemini Live failed: {e}"})
        except Exception:
            pass
    finally:
        if adk_task and not adk_task.done():
            adk_task.cancel()
        dur = time.time() - session_start
        # Log voice session cost estimate
        estimated_cost = (dur / 60) * VOICE_MINUTE_RATE
        logger.info(
            "Dante Live ended",
            user_id=user_id,
            duration_sec=round(dur, 1),
            turns=turn_count,
            estimated_cost_usd=round(estimated_cost, 6),
        )
        # Track cost in the cost tracker
        try:
            await cost_tracker.record_voice_session(user_id, dur, turn_count, estimated_cost)
        except Exception:
            pass  # Non-critical — don't fail session cleanup
        try:
            await websocket.close()
        except Exception:
            pass
