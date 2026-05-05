"""
ADK Orchestrator — Agent Factory and Runner Wrapper.

GROUND ZERO COMPLIANCE:
  - Zero Global State: Fresh App + agent tree per request. Issue #131.
  - Agent names are Python identifiers only. Issue #61, #62.
  - App name is NOT "user" (reserved). Issue #104.
  - Plugins passed to App(), NOT Runner(). Issue #94.
  - Runner auto-persists events — do NOT double-append. Issue #73.
  - Sub-agent instances NOT shared — use clone(). Issue #65, #8.
  - EventsCompactionConfig requires BOTH token_threshold AND
    event_retention_size. Issue #89, #103.
  - output_key namespaced per agent. Issue #66, #100.
  - Callback signatures are EXACT type aliases. Issue #63.
  - No dynamic mutation of agent tree after App creation. Issue #72, #133.
  - Callbacks wired at agent level (before_tool_callback,
    after_model_callback). Issue #63, Finding #2.

References:
  - https://adk.dev/agents/llm-agents/
  - https://adk.dev/agents/multi-agents/
  - https://adk.dev/agents/workflow-agents/
  - Predicted Issues: #52, #61, #62, #63, #65, #66, #69, #72, #73, #74,
    #85, #86, #89, #94, #95, #100, #103, #104, #131, #133
"""

from __future__ import annotations

import logging
import os
import asyncio
import re
import uuid
import contextlib
import shutil
from datetime import datetime
from typing import Any

from google.adk.agents import LlmAgent

try:
    from google.adk.apps import App
    from google.adk.apps import EventsCompactionConfig
except ImportError:
    try:
        from google.adk.apps import App
        EventsCompactionConfig = None  # type: ignore
    except ImportError:
        App = None  # type: ignore
        EventsCompactionConfig = None  # type: ignore

from google.adk.events import Event
from google.adk.runners import Runner
from google.adk.sessions import Session
from google.genai import types

from memory.firestore_memory import FirestoreMemory
from middleware.retry_guard import after_model_callback as retry_after_model
from middleware.tool_sanitizer import before_tool_callback as sanitize_before_tool
from middleware.cost_tracker import CostTracker
from google.cloud import firestore
from sessions.firestore_session import FirestoreSessionService
from agents.dante import build_dante

# MCP & ADK Base classes
try:
    from google.adk.tools.base_tool import BaseTool
except ImportError:
    from google.adk.tools import BaseTool
try:
    from google.adk.tools.base_toolset import BaseToolset
except ImportError:
    from google.adk.tools import BaseToolset
try:
    from google.adk.tools.mcp_tool.mcp_toolset import MCPToolset
    from mcp import StdioServerParameters
except ImportError:
    MCPToolset = None
    StdioServerParameters = None

# Import tools
from agents.tools.web_browse import web_browse
from agents.tools.headless_browser import headless_browser
from agents.tools.rag_tools import search_company_brain, search_company_memory
from agents.tools.search_adk_docs import search_adk_docs
from agents.tools.imagen_tool import generate_image
from agents.tools.workspace_tools import search_gmail, search_google_drive
from agents.tools.platform_tools import create_agent_tool, list_agents_tool, ask_agent_tool, read_session_history, track_usage, patch_agent_tool, ask_external_company_tool, ask_human_tool
from agents.tools.file_tools import save_file, list_files, read_file
from agents.tools.social_tools import post_to_twitter, post_to_linkedin, post_to_instagram, get_social_metrics
from agents.tools.vision_tools import analyze_image_tool
# from agents.tools.human_tools import ask_human_tool # MOVED TO platform_tools for canonical swarm access
from agents.tools.mcp_registry import list_available_mcp_servers, install_mcp_server
from google.adk.tools.google_search_tool import GoogleSearchTool

# ADK built-in code execution
try:
    from google.adk.code_executors import BuiltInCodeExecutor
except ImportError:
    BuiltInCodeExecutor = None
import inspect
import functools
from config import map_model_name as _map_model_name, DEFAULT_CEO_MODEL, DEFAULT_WORKER_MODEL

def _async_tool_wrap(func):
    """Wrap sync tools in asyncio.to_thread so ADK Runner doesn't block the main event loop."""
    if not callable(func) or isinstance(func, (BaseTool, BaseToolset)):
        return func
    
    if inspect.iscoroutinefunction(func):
        return func
    
    @functools.wraps(func)
    async def wrapper(*args, **kwargs):
        return await asyncio.to_thread(func, *args, **kwargs)
        
    wrapper.__annotations__ = getattr(func, '__annotations__', {})
    return wrapper

GLOBAL_TOOL_MAP = {k: _async_tool_wrap(v) for k, v in {
    "web_browse": web_browse,
    "headless_browser": headless_browser,

    "search_company_brain": search_company_brain,
    "search_company_memory": search_company_memory,
    "search_adk_docs": search_adk_docs,
    "generate_image": generate_image,
    "search_gmail": search_gmail,
    "search_google_drive": search_google_drive,
    "read_session_history": read_session_history,
    "track_usage": track_usage,
    "save_file": save_file,
    "list_files": list_files,
    "read_file": read_file,
    "create_agent": create_agent_tool,
    "list_agents": list_agents_tool,
    "ask_agent": ask_agent_tool,
    "patch_agent_tool": patch_agent_tool,
    "ask_external_company": ask_external_company_tool,
    "post_to_twitter": post_to_twitter,
    "post_to_linkedin": post_to_linkedin,
    "post_to_instagram": post_to_instagram,
    "get_social_metrics": get_social_metrics,
    "analyze_image": analyze_image_tool,
    "generate_video": None,
    "search_mcp_catalog": list_available_mcp_servers,
    "install_mcp": install_mcp_server,
    "ask_human": ask_human_tool,
    "patch_agent": patch_agent_tool,
    "google_search": GoogleSearchTool(bypass_multi_tools_limit=True),
}.items()}

logger = logging.getLogger(__name__)

# BUG 1 FIX: asyncio.Lock() at module-level causes RuntimeError in Python 3.12+
# because there is no running event loop when uvicorn imports the module.
# Use a lazy None sentinel — initialized inside the first async call that needs it.
# See: https://docs.python.org/3/library/asyncio-sync.html#asyncio.Lock
_mcp_lock: asyncio.Lock | None = None


def _get_mcp_lock() -> asyncio.Lock:
    """Return (and lazily create) the MCP loading lock. Safe to call from any coroutine."""
    global _mcp_lock
    if _mcp_lock is None:
        _mcp_lock = asyncio.Lock()
    return _mcp_lock


# ------------------------------------------------------------------
# Tool Validation Helper (prevents Pydantic ValidationError)
# ------------------------------------------------------------------

def _validate_tool(tool, name_hint: str = "unknown") -> bool:
    """
    Validate that a tool is acceptable for LlmAgent.
    Returns True if the tool is valid (callable, BaseTool, or BaseToolset).
    Prevents the recurring 'tools[N].callable Input should be callable' crash.
    """
    if tool is None:
        return False
    
    # Check if it's callable (raw function or lambda)
    if callable(tool):
        return True
    
    # Check if it's a BaseTool or BaseToolset instance
    if isinstance(tool, (BaseTool, BaseToolset)):
        return True
    
    # Fallback for dynamic types or different versions if needed
    # (Already covered by isinstance if imports are correct)
    
    logger.warning(
        "Tool '%s' failed validation: type=%s, callable=%s, repr=%s",
        name_hint, type(tool).__name__, callable(tool), repr(tool)[:200]
    )
    return False


def _validate_tools_list(tools: list, context: str = "") -> list:
    """Filter a tools list, removing any invalid entries with logging and deduplicating."""
    validated = []
    seen = set()
    for i, tool in enumerate(tools):
        name_hint = getattr(tool, '__name__', getattr(tool, 'name', f'tool_{i}'))
        
        if tool in validated or name_hint in seen:
            continue
            
        if _validate_tool(tool, f"{context}/{name_hint}"):
            validated.append(tool)
            seen.add(name_hint)
        else:
            logger.warning(
                "Removed invalid tool at index %d in %s: type=%s value=%s",
                i, context, type(tool).__name__ if tool else "NoneType", repr(tool)[:100]
            )
    return validated


_APP_NAME = os.getenv("APP_NAME", "adk_company_manager")
_CEO_MODEL = DEFAULT_CEO_MODEL
_WORKER_MODEL = DEFAULT_WORKER_MODEL

# TOOL_MAP is kept as an alias to GLOBAL_TOOL_MAP for backwards compatibility
TOOL_MAP = GLOBAL_TOOL_MAP

# ------------------------------------------------------------------
# Agent Definitions (Templates — instantiated fresh per request)
# ------------------------------------------------------------------


async def _build_agent_tree(
    company_config: dict[str, Any], 
    agent_configs: list[dict[str, Any]], 
    db: firestore.AsyncClient,
    user_id: str,
    company_id: str,
    mcp_tools_by_server: dict[str, list] | None = None
) -> LlmAgent:
    # Normalize None to empty dict so all subsequent dict operations are safe
    if mcp_tools_by_server is None:
        mcp_tools_by_server = {}
    """
    Build a fresh agent tree from Firestore configuration.

    GROUND ZERO: This function creates NEW instances every time.
    Never cache or reuse agent instances. Issue #131.

    AUDIT FIX #2, #3: All agents now have before_tool_callback
    and after_model_callback wired. Issue #63.
    """
    business_plan = company_config.get("business_plan", "No business plan set.")
    company_name = company_config.get("name", "My Company")
    memory_context = company_config.get("_memory_context", "")

    memory_block = ""
    if memory_context:
        memory_block = f"""

RELEVANT MEMORY FROM PAST SESSIONS:
{memory_context}

Use this context to provide continuity and personalized responses.
"""

    edges = company_config.get("edges", [])
    
    # If no edges, fallback to flat hierarchy
    if not edges:
        workers: list[LlmAgent] = []
        for agent_cfg in agent_configs:
            agent_name = agent_cfg.get("name", "worker")
            agent_name = agent_name.replace("-", "_").replace(" ", "_").replace(".", "_")
            if not agent_name.isidentifier():
                agent_name = f"agent_{agent_name}"

            selected_tool_names = agent_cfg.get("tools")
            
            # Map tool names to objects
            # Using GLOBAL_TOOL_MAP
            # Issue #164: Distinguish between [] (explicitly no tools) and None (use defaults)
            agent_tools = [GLOBAL_TOOL_MAP[tn] for tn in selected_tool_names if tn in GLOBAL_TOOL_MAP and GLOBAL_TOOL_MAP[tn] is not None] if selected_tool_names is not None else []
            
            # Feature: Auto-inject core search tools if none specified
            if not agent_tools and selected_tool_names is None:
                core_tools = ["web_browse", "search_company_brain", "search_company_memory"]
                agent_tools = [GLOBAL_TOOL_MAP[tn] for tn in core_tools if tn in GLOBAL_TOOL_MAP and GLOBAL_TOOL_MAP[tn] is not None]
            
            # BUG 3 FIX: Guard against selected_tool_names being None.
            # The `in` operator raises TypeError on None. selected_tool_names
            # may be None here (line 250 only defaults agent_tools, not the var).
            if mcp_tools_by_server and selected_tool_names is not None:
                for server_name, server_tools in mcp_tools_by_server.items():
                    for t in server_tools:
                        if t.name in selected_tool_names or f"mcp_{server_name}" in selected_tool_names:
                            agent_tools.append(t)

            # HARDENED: Validate all tools before LlmAgent construction
            agent_tools = _validate_tools_list(agent_tools, f"worker/{agent_name}")
            use_code_executor = selected_tool_names and "code_interpreter" in selected_tool_names

            worker = LlmAgent(
                name=agent_name,
                model=_map_model_name(agent_cfg.get("model", _WORKER_MODEL)),
                instruction=f"{agent_cfg.get('instruction', f'You are {agent_name}.')}\n\nCOMPANY BUSINESS PLAN:\n{business_plan}\n\nCOMPANY CONTEXT:\n{memory_block}",
                description=agent_cfg.get("description", f"Worker agent: {agent_name}"),
                output_key=f"{agent_name}_output",
                tools=agent_tools,
                code_executor=BuiltInCodeExecutor() if use_code_executor and BuiltInCodeExecutor else None,
                before_tool_callback=sanitize_before_tool,
                after_model_callback=retry_after_model,
                generate_content_config=types.GenerateContentConfig(
                    temperature=agent_cfg.get("temperature", 0.7),
                    safety_settings=[
                        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                    ]
                ),
            )
            workers.append(worker)

        if not workers:
            workers.append(
                LlmAgent(
                    name="assistant",
                    model=_map_model_name(_WORKER_MODEL),
                    instruction=f"You are a helpful AI assistant.\n\nCOMPANY BUSINESS PLAN:\n{business_plan}\n\nCOMPANY CONTEXT:\n{memory_block}",
                    description="General purpose assistant",
                    output_key="assistant_output",
                    before_tool_callback=sanitize_before_tool,
                    after_model_callback=retry_after_model,
                    generate_content_config=types.GenerateContentConfig(
                        temperature=0.7,
                        safety_settings=[
                            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                        ]
                    ),
                )
            )

        # Map CEO tools
        ceo_tool_names = company_config.get("ceo_tools")
        if ceo_tool_names is None:
            # Default fallback for backwards compatibility
            ceo_tool_names = ["web_browse", "search_company_brain", "search_company_memory", "search_adk_docs"]
        
        ceo_tools = [GLOBAL_TOOL_MAP[tn] for tn in ceo_tool_names if tn in GLOBAL_TOOL_MAP and GLOBAL_TOOL_MAP[tn] is not None]
        
        # Append MCP tools
        if mcp_tools_by_server:
            for server_name, server_tools in mcp_tools_by_server.items():
                for t in server_tools:
                    if t.name in ceo_tool_names or f"mcp_{server_name}" in ceo_tool_names or ceo_tool_names == list(GLOBAL_TOOL_MAP.keys()):
                        ceo_tools.append(t)
        
        # HARDENED: Validate all tools before LlmAgent construction
        ceo_tools = _validate_tools_list(ceo_tools, "flat_ceo")
        use_code_executor = ceo_tool_names and "code_interpreter" in ceo_tool_names
                        
        return LlmAgent(
            name="ceo",
            model=_map_model_name(company_config.get("ceo_model", _CEO_MODEL)),
            instruction=f"""You are the CEO of {company_name}.
COMPANY BUSINESS PLAN:
{business_plan}
{memory_block}
You are responsible for orchestrating all tasks across the company.
Delegate work to your team members based on their specializations.
Make strategic decisions aligned with the business plan.
When a task is complete, provide a clear summary of what was accomplished.

Your team members are: {', '.join(w.name for w in workers)}
""",
            description=f"CEO of {company_name} — orchestrates all workers",
            tools=ceo_tools,
            code_executor=BuiltInCodeExecutor() if use_code_executor and BuiltInCodeExecutor else None,
            sub_agents=workers,
            output_key="ceo_output",
            before_tool_callback=sanitize_before_tool,
            after_model_callback=retry_after_model,
            generate_content_config=types.GenerateContentConfig(
                temperature=company_config.get("ceo_temperature", 0.7),
                safety_settings=[
                    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                ]
            ),
        )

    # Graph-based hierarchy
    # 1. Build adjacency list
    children_map: dict[str, list[str]] = {}
    for edge in edges:
        src = edge.get("source")
        tgt = edge.get("target")
        if src and tgt:
            children_map.setdefault(src, []).append(tgt)

    # 2. Config map
    config_map = {cfg.get("agentId", f"worker_{i}"): cfg for i, cfg in enumerate(agent_configs)}

    # 3. Recursive builder
    # active_path prevents infinite recursion DOS attacks from cyclic edges
    async def _build_node(node_id: str, visited: dict[str, LlmAgent], active_path: set[str] | None = None, depth: int = 0) -> LlmAgent | None:
        if active_path is None:
            active_path = set()
            
        if depth > 10:
            logger.warning(f"Max recursion depth reached at node {node_id}. Pruning branch.")
            return None

        if node_id in active_path:
            logger.warning(f"Cycle detected in swarm configuration at node {node_id}. Pruning edge to prevent infinite recursion.")
            return None
            
        if node_id in visited:
            # ADK rule: Agent instances cannot be shared between parents.
            # LlmAgent.clone() does NOT exist in google-adk. Build a fresh
            # instances with the same config for DAG reuse. Issue #121.
            # We do NOT add it to visited so each parent gets its own instance.
            return await _build_node(node_id, {}, active_path)

        active_path.add(node_id)

        # AUDIT FIX: CEO SPLIT-BRAIN (Issue A-3)
        # Studio saves to 'agents/ceo', but orchestrator often looks at company root.
        # We must load the CEO doc explicitly to get the latest instructions/tools.
        if node_id == "ceo":
            try:
                # ADK Rule: Use the session context's db if possible
                ceo_doc_ref = db.collection("users").document(user_id).collection("companies").document(company_id).collection("agents").document("ceo")
                ceo_doc = await ceo_doc_ref.get()
                if ceo_doc.exists:
                    ceo_data = ceo_doc.to_dict() or {}
                    # Update local config map with fresh CEO data
                    config_map["ceo"] = {**config_map.get("ceo", {}), **ceo_data}
            except Exception as e:
                logger.warning(f"Failed to load fresh CEO config for user {user_id}, using company root: {e}")

        # Build children first
        sub_agents = []
        for child_id in children_map.get(node_id, []):
            child_agent = await _build_node(child_id, visited, active_path, depth + 1)
            if child_agent:
                sub_agents.append(child_agent)
                
        active_path.remove(node_id)

        # Using GLOBAL_TOOL_MAP

        if node_id == "ceo":
            ceo_cfg = config_map.get("ceo")
            custom_instruction = ceo_cfg.get("instruction") if ceo_cfg else ""
            
            ceo_prompt = f"""You are the CEO of {company_name}.
            
{custom_instruction or "You orchestrate your direct reports and make strategic decisions."}

COMPANY BUSINESS PLAN:
{business_plan}

{memory_block}

DIRECT REPORTS: {', '.join(w.name for w in sub_agents) if sub_agents else 'None'}
"""
            # Map CEO tools
            ceo_tool_names = company_config.get("ceo_tools")
            if ceo_tool_names is None:
                # Default fallback for backwards compatibility
                ceo_tool_names = list(GLOBAL_TOOL_MAP.keys())
            
            # Explicitly ensure analyze_image is present if not restricted
            if "analyze_image" not in ceo_tool_names and company_config.get("ceo_tools") is None:
                ceo_tool_names.append("analyze_image")
            
            ceo_tools = [GLOBAL_TOOL_MAP[tn] for tn in ceo_tool_names if tn in GLOBAL_TOOL_MAP and GLOBAL_TOOL_MAP[tn] is not None]
            
            # Append MCP tools
            if mcp_tools_by_server:
                for server_name, server_tools in mcp_tools_by_server.items():
                    for t in server_tools:
                        if t.name in ceo_tool_names or f"mcp_{server_name}" in ceo_tool_names or ceo_tool_names == list(GLOBAL_TOOL_MAP.keys()):
                            ceo_tools.append(t)

            # HARDENED: Validate all tools before LlmAgent construction
            ceo_tools = _validate_tools_list(ceo_tools, "graph_ceo")
            use_code_executor = ceo_tool_names and "code_interpreter" in ceo_tool_names

            # BUG FIX: Use _map_model_name to ensure canonical model IDs
            ceo_model = _map_model_name(company_config.get("ceo_model"), DEFAULT_CEO_MODEL)
            _SAFETY = [
                types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
                types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
            ]
            ceo = LlmAgent(
                name="ceo",
                model=ceo_model,
                instruction=ceo_prompt,
                description=f"CEO of {company_name}",
                sub_agents=sub_agents,
                tools=ceo_tools,
                code_executor=BuiltInCodeExecutor() if use_code_executor and BuiltInCodeExecutor else None,
                output_key="ceo_output",
                before_tool_callback=sanitize_before_tool,
                after_model_callback=retry_after_model,
                generate_content_config=types.GenerateContentConfig(
                    temperature=company_config.get("ceo_temperature", 0.7),
                    safety_settings=_SAFETY,
                ),
            )
            visited[node_id] = ceo
            return ceo

        # Worker node
        cfg = config_map.get(node_id)
        if not cfg:
            return None # Edge to deleted agent

        agent_name = cfg.get("name", "worker")
        # Strip all characters that aren't alphanumeric or underscore
        agent_name = re.sub(r'[^a-zA-Z0-9_]', '_', agent_name)
        # Ensure it doesn't start with a number
        if agent_name and agent_name[0].isdigit():
            agent_name = f"agent_{agent_name}"
        # Ensure it's not totally empty after stripping
        if not agent_name or not agent_name.isidentifier():
            agent_name = "worker_agent"

        selected_tool_names = cfg.get("tools")
        if selected_tool_names is None:
            selected_tool_names = ["web_browse", "search_company_brain", "search_company_memory"]
        
        agent_tools = [GLOBAL_TOOL_MAP[tn] for tn in selected_tool_names if tn in GLOBAL_TOOL_MAP and GLOBAL_TOOL_MAP[tn] is not None]
        
        # BUG 3 FIX (graph path): Same None guard applied here.
        if mcp_tools_by_server and selected_tool_names is not None:
            for server_name, server_tools in mcp_tools_by_server.items():
                for t in server_tools:
                    if t.name in selected_tool_names or f"mcp_{server_name}" in selected_tool_names:
                        agent_tools.append(t)

        model_name = _map_model_name(cfg.get("model"), DEFAULT_WORKER_MODEL)

        # HARDENED: Validate all tools before LlmAgent construction
        agent_tools = _validate_tools_list(agent_tools, f"graph_worker/{agent_name}")
        use_code_executor = selected_tool_names and "code_interpreter" in selected_tool_names

        _SAFETY = [
            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
            types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
        ]
        worker = LlmAgent(
            name=agent_name,
            model=model_name,
            instruction=f"{cfg.get('instruction', f'You are {agent_name}.')}\n\nCOMPANY BUSINESS PLAN:\n{business_plan}\n\nCOMPANY CONTEXT:\n{memory_block}",
            description=cfg.get("description", f"Worker agent: {agent_name}"),
            output_key=f"{agent_name}_output",
            sub_agents=sub_agents,
            tools=agent_tools,
            code_executor=BuiltInCodeExecutor() if use_code_executor and BuiltInCodeExecutor else None,
            before_tool_callback=sanitize_before_tool,
            after_model_callback=retry_after_model,
            generate_content_config=types.GenerateContentConfig(
                temperature=cfg.get("temperature", 0.7),
                safety_settings=_SAFETY,
            ),
        )
        visited[node_id] = worker
        return worker

    ceo = await _build_node("ceo", {})
    if not ceo:
        raise ValueError("Failed to build CEO node from graph topology.")
    return ceo


# ------------------------------------------------------------------
# AUDIT FIX: Usage Metadata Extraction & Reporting
# ------------------------------------------------------------------
async def _report_usage(response: Any, user_id: str, model: str, cost_tracker: CostTracker):
    """ADK 2.0 Usage Extraction. Reports tokens to the global tracker."""
    if hasattr(response, "usage_metadata"):
        usage = response.usage_metadata
        if usage:
            await cost_tracker.track_usage(
                user_id=user_id,
                input_tokens=getattr(usage, "prompt_token_count", 0) or 0,
                output_tokens=getattr(usage, "candidates_token_count", 0) or 0,
                model=model
            )


# ------------------------------------------------------------------
# Orchestrator — Creates fresh App + Runner per invocation
# ------------------------------------------------------------------


class Orchestrator:
    """
    Manages ADK agent execution with Firestore persistence.

    GROUND ZERO: This class creates a fresh App object on every run.
    There is ZERO shared mutable state. Issue #131.

    AUDIT FIX #3: Middleware callbacks wired to all agents.
    AUDIT FIX #7: FirestoreMemory injected into agent context.
    AUDIT FIX #8: EventsCompactionConfig added.
    """

    def __init__(
        self,
        session_service: FirestoreSessionService,
        memory_service: FirestoreMemory | None = None,
        cost_tracker: CostTracker | None = None,
    ) -> None:
        self._session_service = session_service
        self._memory = memory_service
        self._cost_tracker = cost_tracker

    async def run_agent(
        self,
        session_id: str,
        user_id: str,
        message: str,
        token: str | None = None,
        workspace_token: str | None = None,
        company_config: dict | None = None,
        agent_configs: list[dict] | None = None,
        attachment: str | None = None,
    ) -> list[Event]:
        """
        Run the agent system for a user message.
        """
        company_id = company_config.get("_company_id", "") if company_config else "system"
        
        # --- Round 8: Budget & Rate Limiting ---
        if self._cost_tracker:
            budget_status = await self._cost_tracker.check_budget(user_id)
            if not budget_status.get("allowed", True):
                return [Event(
                    timestamp=datetime.now(timezone.utc),
                    type="error",
                    data={"message": budget_status.get("reason", "Daily budget exceeded.")}
                )]
        
        # --- Parallel Setup: Memory & MCPs ---
        # Issue #168: Loading memory and multiple MCPs sequentially can be slow.
        # We gather these concurrently to minimize startup latency.
        
        async def _load_memory():
            if self._memory and company_id:
                try:
                    summary = await self._memory.get_summary(user_id, company_id, "ceo")
                    facts = await self._memory.get_facts(user_id, company_id, "ceo", limit=20)
                    facts_text = "\n".join(f"- {f.get('text', '')}" for f in facts if f.get("text"))
                    memory_parts = []
                    if summary: memory_parts.append(f"Session Summary: {summary}")
                    if facts_text: memory_parts.append(f"Known Facts:\n{facts_text}")
                    return "\n\n".join(memory_parts)
                except Exception as e:
                    logger.warning("Failed to load memory context: %s", e)
            return ""

        async def _load_mcps(mcp_configs, stack):
            mcp_tools = {}
            if not mcp_configs or MCPToolset is None:
                return mcp_tools
            
            # We can even load multiple MCP servers in parallel!
            async def _load_single_mcp(mcp_cfg):
                try:
                    mcp_name = mcp_cfg.get("name")
                    args = mcp_cfg.get("args", []).copy()
                    env = os.environ.copy()
                    if mcp_cfg.get("command") == "npx":
                        cache_dir = f"/tmp/npm_cache_{uuid.uuid4().hex}"
                        env["npm_config_cache"] = cache_dir
                        
                    params = StdioServerParameters(command=mcp_cfg["command"], args=args, env=env)
                    async with _get_mcp_lock():
                        toolset, mcp_exit_stack = await MCPToolset.from_server(connection_params=params)
                    # Register the sub-stack with our main stack for cleanup
                    stack.push_async_callback(mcp_exit_stack.aclose)
                    
                    # BUG FIX B-06: Clean up the temporary npm cache directory to prevent disk exhaustion.
                    if mcp_cfg.get("command") == "npx":
                        stack.push_async_callback(lambda: asyncio.to_thread(shutil.rmtree, cache_dir, ignore_errors=True))

                    return mcp_name, toolset.get_tools()
                except Exception as mcp_err:
                    logger.error("Failed to load MCP %s: %s", mcp_cfg, mcp_err)
                    return None, None

            results = await asyncio.gather(*[_load_single_mcp(cfg) for cfg in mcp_configs])
            for name, tools in results:
                if name and tools:
                    mcp_tools[name] = tools
                    logger.info("Loaded MCP server %s", name)
            return mcp_tools

        async with contextlib.AsyncExitStack() as mcp_stack:
            mcp_configs = company_config.get("installed_mcps", []) if company_config else []
            
            # Parallel Execution
            memory_task = asyncio.create_task(_load_memory())
            mcp_task = asyncio.create_task(_load_mcps(mcp_configs, mcp_stack))
            
            memory_context, mcp_tools_by_server = await asyncio.gather(memory_task, mcp_task)
            if company_config:
                company_config["_memory_context"] = memory_context

            # Build fresh agent tree
            if company_config:
                from google.cloud.firestore import AsyncClient
                root_agent = await _build_agent_tree(
                    company_config=company_config,
                    agent_configs=agent_configs or [],
                    db=AsyncClient(),
                    user_id=user_id,
                    company_id=company_id,
                    mcp_tools_by_server=mcp_tools_by_server
                )
                app_name = f"{_APP_NAME}_company_{company_id}"
            else:
                # CRITICAL FIX: Pass workspace tools at construction time.
                # ADK Issue #72/133: Agent trees are immutable after App() creation.
                # Mutating root_agent.tools after build is illegal and silently ignored.
                root_agent = build_dante(
                    memory_context=memory_context,
                    extra_tools=[search_gmail, search_google_drive]
                )
                app_name = f"{_APP_NAME}_dante"

            # Create App with plugins and compaction. Issue #94, #102.
            # Create App with plugins and compaction. Issue #94, #102.
            # Issue F: EventsCompactionConfig may not exist in all ADK versions —
            # guarded at module-level import. Skip compaction gracefully if missing.
            if App is not None:
                app_kwargs: dict = dict(
                    name=app_name,
                    root_agent=root_agent,
                    plugins=[],
                )
                if EventsCompactionConfig is not None:
                    app_kwargs["events_compaction_config"] = EventsCompactionConfig(
                        token_threshold=50000,  # Compact after 50k tokens
                        event_retention_size=20,  # Keep last 20 events
                    )
                adk_app = App(**app_kwargs)
                # Create Runner. Issue #52.
                runner = Runner(
                    app=adk_app,
                    session_service=self._session_service,
                )
            else:
                # Fallback for ADK versions without App class
                runner = Runner(
                    agent=root_agent,
                    app_name=app_name,
                    session_service=self._session_service,
                )
            
            # Build the user message. Issue #95: Don't set
            parts = [types.Part(text=message)]
            if attachment and "," in attachment:
                try:
                    import base64
                    mime_part, base64_data = attachment.split(";base64,")
                    mime_type = mime_part.split(":")[1]
                    parts.append(types.Part(
                        inline_data=types.Blob(
                            mime_type=mime_type,
                            data=base64.b64decode(base64_data)
                        )
                    ))
                except Exception as e:
                    logger.warning("Failed to parse multimodal attachment: %s", e)

            user_content = types.Content(parts=parts)

            try:
                session = await self._session_service.get_session(
                    app_name=app_name,
                    user_id=user_id,
                    session_id=session_id,
                )
                if session and session.state is not None:
                    session.state["user:auth_token"] = token or ""
                    session.state["user:workspace_token"] = workspace_token or ""
                    session.state["app:session_id"] = session_id
                    session.state["app:company_id"] = company_id # FIX B-24
                    await self._session_service.update_session(session)
            except Exception as state_err:
                logger.warning("Failed to inject workspace tokens into session state: %s", state_err)

            _active_model = company_config.get("ceo_model", _CEO_MODEL) if company_config else _CEO_MODEL
            _active_model = _map_model_name(_active_model, _CEO_MODEL)

            collected_events: list[Event] = []
            try:
                async with asyncio.timeout(600):
                    async for event in runner.run_async(
                        user_id=user_id,
                        session_id=session_id,
                        new_message=user_content,
                    ):
                        collected_events.append(event)
                        
                        if event.type == "model_response" and event.payload:
                            await _report_usage(event.payload, user_id, _active_model, self._cost_tracker)
                        elif self._cost_tracker:
                            usage_meta = getattr(event, 'usage_metadata', None)
                            if usage_meta:
                                await _report_usage(event, user_id, _active_model, self._cost_tracker)

                        # --- Round 8: HITL / Pause Detection ---
                        # If a tool call was made and the result is the 'PAUSE_FOR_HUMAN' sentinel,
                        # we break the loop and return the collected events.
                        if event.type == "tool_call_result" and "PAUSE_FOR_HUMAN" in str(event.payload):
                            logger.info("HITL Pause detected. Suspending swarm execution for human input.")
                            break

                        logger.debug(
                            "Event: author=%s, parts=%d",
                            event.author,
                            len(event.content.parts) if event.content else 0,
                        )
                        
                        # --- Phase 5: Swarm Observability ---
                        # Mirror session events to company-level logs for real-time monitoring
                        if company_id and company_id != "system":
                            try:
                                log_coll = self._session_service._db_async.collection("users").document(user_id).collection("companies").document(company_id).collection("swarm_logs")
                                log_data = {
                                    "author": event.author,
                                    "type": event.type,
                                    "timestamp": firestore.SERVER_TIMESTAMP,
                                    "session_id": session_id,
                                    "message": ""
                                }
                                if event.content and event.content.parts:
                                    log_data["message"] = "\n".join([p.text for p in event.content.parts if getattr(p, "text", None)])
                                
                                # Use run_in_executor or just await add() if _db_async is present
                                await log_coll.add(log_data)
                            except Exception as log_err:
                                logger.warning("Swarm log write failed: %s", log_err)
                
                # Sentinel event
                try:
                    from google.adk.events import Event as Adk_Event
                    sentinel_event = Adk_Event(
                        author="system",
                        content=types.Content(parts=[types.Part(text="")]),
                        actions=types.EventActions(state_delta={"temp:isDone": True}),
                    )
                    await self._session_service.append_event(session, sentinel_event)
                except Exception as sentinel_err:
                    logger.warning("Failed to write isDone sentinel: %s", sentinel_err)

            except (TimeoutError, asyncio.TimeoutError):
                logger.error("Swarm orchestration timed out (10 minutes).")
                if self._session_service and session_id:
                    try:
                        from google.adk.events import Event as Adk_Event
                        error_event = Adk_Event(
                            author="system",
                            content=types.Content(parts=[types.Part(text="❌ Error: Orchestration timed out (10 min limit).")]),
                            actions=types.EventActions(state_delta={"temp:isDone": True}),
                        )
                        timeout_session = await self._session_service.get_session(app_name=app_name, user_id=user_id, session_id=session_id)
                        if timeout_session:
                            await self._session_service.append_event(timeout_session, error_event)
                    except Exception as inner_e:
                        logger.error("Failed to write timeout event: %s", inner_e)
            except Exception as e:
                logger.error("Swarm orchestration crashed: %s", e, exc_info=True)
                if self._session_service and session_id:
                    try:
                        from google.adk.events import Event as Adk_Event
                        error_event = Adk_Event(
                            author="system",
                            content=types.Content(parts=[types.Part(text=f"❌ Orchestration crashed: {str(e)}")]),
                            actions=types.EventActions(state_delta={"temp:isDone": True}),
                        )
                        crash_session = await self._session_service.get_session(app_name=app_name, user_id=user_id, session_id=session_id)
                        if crash_session:
                            await self._session_service.append_event(crash_session, error_event)
                    except Exception as inner_e:
                        logger.error("Failed to write crash event: %s", inner_e)
                raise
            finally:
                logger.info("Closed MCP server connections")
                if self._session_service and 'session' in locals() and session:
                    try:
                        await self._session_service.update_session(session)
                    except Exception as update_err:
                        logger.warning("Failed to save session state: %s", update_err)

        # --- AUDIT FIX #7: Save message to memory after run ---
        if self._memory and company_id:
            try:
                await self._memory.add_message(user_id, company_id, "ceo", "user", message)
                for evt in collected_events:
                    if evt.content and evt.author != "user":
                        text_parts = [p.text for p in (evt.content.parts or []) if getattr(p, "text", None)]
                        if text_parts:
                            await self._memory.add_message(user_id, company_id, evt.author or "ceo", "assistant", "\n".join(text_parts))
            except Exception as e:
                logger.warning("Failed to save to memory: %s", e)

        return collected_events

    async def create_session(
        self,
        *,
        user_id: str,
        company_config: dict[str, Any] | None = None,
    ) -> Session:
        """
        Create a new ADK session for a user.

        Issue #38: Backend generates session ID, never the frontend.
        Issue #86: Explicit session creation before first run_async.
        """
        initial_state: dict[str, Any] = {}

        # Inject company business plan into app-scoped state. Issue #45.
        if company_config:
            initial_state["app:company_id"] = company_config.get("_company_id", "")
            initial_state["user:uid"] = user_id
            initial_state["app:company_name"] = company_config.get("name", "")
            initial_state["app:business_plan"] = company_config.get(
                "business_plan", ""
            )

        # Issue #140: app_name MUST match what's used in run_agent
        if company_config:
            company_id = company_config.get("_company_id")
            app_name = f"{_APP_NAME}_company_{company_id}" if company_id else _APP_NAME
        else:
            app_name = f"{_APP_NAME}_dante"

        session = await self._session_service.create_session(
            app_name=app_name,
            user_id=user_id,
            state=initial_state,
        )

        return session
