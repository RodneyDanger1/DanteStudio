"""
FastAPI Application — ADK Virtual Company Manager API Gateway.

GROUND ZERO COMPLIANCE:
  - Decoupled Execution: POST /api/agents/run creates asyncio.create_task(),
    returns immediately. Issue #146 (Pillar 1).
  - Health endpoint: GET /health for Cloud Run probes. Issue #82.
  - CORS: Configured for dev; production uses Firebase Hosting rewrites. Issue #77.
  - No GzipMiddleware: breaks streaming. Issue #112.
  - SIGTERM handler: graceful shutdown. Issue #47.
  - Single uvicorn worker: Cloud Run handles horizontal scaling. Issue #127.
  - Auth: asyncio.to_thread() wrapped. Issue #53, #108.

References:
  - https://fastapi.tiangolo.com/tutorial/cors/
  - Predicted Issues: #47, #53, #77, #82, #108, #109, #112, #117, #127, #131
"""

from __future__ import annotations

import time
import json
import asyncio
import logging
import os
import signal
import sys
import uuid
from contextlib import asynccontextmanager
from typing import Any

from dotenv import load_dotenv
load_dotenv()

import structlog
from fastapi import FastAPI, Header, HTTPException, Request, Query, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from google.cloud import firestore  # type: ignore[import-untyped]
from pydantic import BaseModel
import google.genai as genai
from google.genai import types as genai_types

from auth import get_current_user
from memory.firestore_memory import FirestoreMemory
from middleware.cost_tracker import CostTracker
from middleware.retry_guard import retry_on_error
from orchestrator import Orchestrator, GLOBAL_TOOL_MAP
from sessions.firestore_session import FirestoreSessionService
from dante_live import handle_dante_live
from config import (
    MODEL_CATALOG, 
    PRICING, 
    DEFAULT_CEO_MODEL, 
    DEFAULT_WORKER_MODEL,
    SUMMARY_MODEL,
    EMBEDDING_MODEL,
    FACT_EXTRACTION_MODEL,
    map_model_name
)
from utils.firestore_lock import FirestoreDistributedLock
from utils.drift_monitor import monitor_swarm_drift

# OpenTelemetry imports
try:
    from opentelemetry import trace
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor
    from opentelemetry.exporter.cloud_trace import CloudTraceSpanExporter
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
    OTEL_AVAILABLE = True
except ImportError:
    OTEL_AVAILABLE = False

# ------------------------------------------------------------------
# Environment & Logging
# ------------------------------------------------------------------

structlog.configure(
    processors=[
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.StackInfoRenderer(),
        structlog.dev.ConsoleRenderer()
        if os.getenv("ENVIRONMENT") == "development"
        else structlog.processors.JSONRenderer(),
    ],
    wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
    context_class=dict,
    logger_factory=structlog.PrintLoggerFactory(),
    cache_logger_on_first_use=True,
)

# Global registries for decoupled execution stability
_active_tasks: set[asyncio.Task] = set()
_genai_client: genai.Client | None = None
_shutdown_event = asyncio.Event()

def _get_genai_client() -> genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = genai.Client(
            vertexai=True,
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"),
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
        )
    return _genai_client

logger = structlog.get_logger()

# ------------------------------------------------------------------
# Global shutdown flag for graceful SIGTERM handling. Issue #47.
# ------------------------------------------------------------------

def _handle_sigterm(signum: int, frame: Any) -> None:
    """Handle SIGTERM from Cloud Run. Issue #47."""
    logger.info("Received SIGTERM, initiating graceful shutdown...")
    _shutdown_event.set()


# ------------------------------------------------------------------
# Lifespan
# ------------------------------------------------------------------


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    # Register SIGTERM handler. Issue #47.
    signal.signal(signal.SIGTERM, _handle_sigterm)

    logger.info(
        "ADK Virtual Company Manager starting",
        project=os.getenv("GOOGLE_CLOUD_PROJECT"),
        region=os.getenv("GOOGLE_CLOUD_REGION"),
    )

    yield

    # Rule 12 fix: bounded 8-second wait before Cloud Run SIGKILL.
    # Cloud Run default grace period is 10s; we use 8s to leave 2s margin.
    if _active_tasks:
        logger.info("Waiting for %d active tasks (max 8s before Cloud Run SIGKILL)...", len(_active_tasks))
        try:
            await asyncio.wait_for(
                asyncio.gather(*_active_tasks, return_exceptions=True),
                timeout=8.0,
            )
        except asyncio.TimeoutError:
            logger.warning(
                "Graceful shutdown timed out after 8s — %d task(s) may not have finished "
                "writing to Firestore. Consider increasing Cloud Run --timeout.",
                len(_active_tasks),
            )

    logger.info("Shutdown complete")


# ------------------------------------------------------------------
# FastAPI App
# ------------------------------------------------------------------

app = FastAPI(
    title="ADK Virtual Company Manager",
    version="0.1.0",
    lifespan=lifespan,
)

# ------------------------------------------------------------------
# Phase 9: Production Hardening (Cloud Run Tracing)
# ------------------------------------------------------------------
if OTEL_AVAILABLE and os.getenv("ENVIRONMENT") != "development":
    try:
        provider = TracerProvider()
        cloud_trace_exporter = CloudTraceSpanExporter()
        provider.add_span_processor(BatchSpanProcessor(cloud_trace_exporter))
        trace.set_tracer_provider(provider)
        FastAPIInstrumentor.instrument_app(app)
        logger.info("OpenTelemetry & GCP Trace Exporter initialized.")
    except Exception as e:
        logger.error(f"Failed to initialize OpenTelemetry: {e}")

# CORS — only needed for local dev. Production proxies through Firebase Hosting.
# Issue #77, #42, #117.
cors_origins_env = os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
allowed_origins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "https://adk-frontend-manager-640214103957.us-central1.run.app",
    "https://personal-agency-official.web.app",
    "https://personal-agency-official.firebaseapp.com",
]
# Merge env origins with static ones, removing duplicates
cors_origins = list(set(cors_origins_env + allowed_origins))

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# NOTE: Do NOT add GzipMiddleware. It breaks streaming. Issue #112.

# ------------------------------------------------------------------
# Services (initialized once, shared across requests — these are
# stateless service objects, NOT agent state)
# ------------------------------------------------------------------

_db = firestore.AsyncClient()
_session_service = FirestoreSessionService(db=_db)
_memory_service = FirestoreMemory(db=_db)
_cost_tracker = CostTracker(db=_db)

_orchestrator_instance: Orchestrator | None = None

def get_orchestrator() -> Orchestrator:
    global _orchestrator_instance
    if _orchestrator_instance is None:
        _orchestrator_instance = Orchestrator(
            session_service=_session_service,
            memory_service=_memory_service,
            cost_tracker=_cost_tracker
        )
    return _orchestrator_instance


# ------------------------------------------------------------------
# Request/Response Models
# ------------------------------------------------------------------


class RunAgentRequest(BaseModel):
    message: str
    session_id: str | None = None
    company_id: str | None = None
    attachment: str | None = None


class CreateSessionRequest(BaseModel):
    company_id: str | None = None


class CreateCompanyRequest(BaseModel):
    name: str
    business_plan: str = ""


class AgentConfigRequest(BaseModel):
    name: str
    instruction: str
    description: str = ""
    model: str | None = None
    tools: list[str] | None = None
    temperature: float | None = None


class RefineInstructionRequest(BaseModel):
    instruction: str
    role: str
    model: str | None = None


# ------------------------------------------------------------------
# Health Check — Issue #82
# ------------------------------------------------------------------


@app.get("/health")
async def health_check():
    """Cloud Run health probe endpoint. Issue #82."""
    return {"status": "ok", "service": "adk-company-manager"}


@app.get("/api/health")
async def api_health():
    """API health check (proxied through Firebase Hosting)."""
    return {"status": "ok", "service": "adk-company-manager"}


# ------------------------------------------------------------------
# Session Management
# ------------------------------------------------------------------

@app.websocket("/ws/dante-live")
async def websocket_dante_live(
    websocket: WebSocket, 
    token: str = Query(...),
    company_id: str | None = Query(None),
    session_id: str | None = Query(None),
):
    """
    WebSocket endpoint for Gemini Multimodal Live API Voice Mode.
    Token must be passed as query parameter since browsers cannot
    set custom headers on native WebSockets.
    """
    await handle_dante_live(websocket, token, _db, _cost_tracker, company_id, session_id)


@app.post("/api/sessions/create")
async def create_session(
    body: CreateSessionRequest,
    authorization: str | None = Header(None),
):
    """
    Create a new ADK session.

    Issue #38: Backend generates session ID. Frontend NEVER generates its own.
    Issue #86: Explicit session creation before first run_async().
    """
    user = await _authenticate(authorization)

    # Load company config from Firestore if company_id provided
    company_config = None
    if body.company_id:
        company_config = await _load_company_config(user["uid"], body.company_id)

    session = await get_orchestrator().create_session(
        user_id=user["uid"],
        company_config=company_config,
    )

    return {
        "sessionId": session.id,
        "appName": session.app_name,
        "userId": session.user_id,
    }


@app.get("/api/sessions")
async def list_sessions(
    company_id: str | None = Query(None),
    authorization: str | None = Header(None)
):
    """List all sessions for the user, either for Dante or a specific company."""
    user = await _authenticate(authorization)

    app_name = f"{os.getenv('APP_NAME', 'adk_company_manager')}_company_{company_id}" if company_id else f"{os.getenv('APP_NAME', 'adk_company_manager')}_dante"
    
    response = await _session_service.list_sessions(
        app_name=app_name, user_id=user["uid"]
    )
    return {"sessions": [{"sessionId": s.id, "appName": s.app_name, "lastUpdateTime": s.last_update_time} for s in response.sessions]}

@app.delete("/api/sessions/{session_id}")
async def delete_session(
    session_id: str,
    company_id: str | None = Query(None),
    authorization: str | None = Header(None)
):
    """Delete/Archive a specific session."""
    user = await _authenticate(authorization)
    app_name = f"{os.getenv('APP_NAME', 'adk_company_manager')}_company_{company_id}" if company_id else f"{os.getenv('APP_NAME', 'adk_company_manager')}_dante"
    
    await _session_service.delete_session(
        app_name=app_name,
        user_id=user["uid"],
        session_id=session_id
    )
    return {"status": "success"}

@app.get("/api/sessions/{session_id}/events")
async def get_session_events(
    session_id: str,
    company_id: str | None = Query(None),
    authorization: str | None = Header(None)
):
    """Polling fallback for session events."""
    user = await _authenticate(authorization)
    app_id = os.getenv("APP_NAME", "adk_company_manager")
    app_name = f"{app_id}_company_{company_id}" if company_id else f"{app_id}_dante"
    
    session = await _session_service.get_session(
        app_name=app_name,
        user_id=user["uid"],
        session_id=session_id
    )
    
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    return {"events": [e.model_dump(by_alias=True, mode="json") for e in session.events]}


# ------------------------------------------------------------------
# Agent Execution
# ------------------------------------------------------------------


@app.post("/api/agents/run")
async def run_agent(
    body: RunAgentRequest,
    authorization: str | None = Header(None),
    x_workspace_token: str | None = Header(None, alias="X-Workspace-Token"),
):
    """
    Run the agent system for a single user message.

    ARCHITECTURAL DECISION (Pillar 1):
    This endpoint creates an asyncio.create_task() and returns immediately.
    If we awaited the runner directly, closing the browser tab would kill
    the entire orchestration via CancelledError.

    The frontend watches progress via Firestore onSnapshot(). Issue #113, #114.

    AUDIT FIX #6: Budget check before execution.
    """
    user = await _authenticate(authorization)

    if _shutdown_event.is_set():
        raise HTTPException(
            status_code=503,
            detail="Server is shutting down. Please retry shortly.",
        )

    # AUDIT FIX #6 / Phase 12: Adaptive Rate Limiting
    rate_limit_info = await _cost_tracker.check_budget(user["uid"])
    if not rate_limit_info["allowed"]:
        headers = {}
        if rate_limit_info["retry_after"] > 0:
            headers["Retry-After"] = str(rate_limit_info["retry_after"])
        raise HTTPException(
            status_code=429,
            detail=rate_limit_info["reason"],
            headers=headers
        )

    # Load company config if specified
    company_config = None
    agent_configs: list[dict] = []
    if body.company_id:
        company_config = await _load_company_config(user["uid"], body.company_id)
        agent_configs = await _load_agent_configs(user["uid"], body.company_id)
        # Pass company_id through for memory loading. AUDIT FIX #7.
        if company_config:
            company_config["_company_id"] = body.company_id

    # Create session if not provided. Issue #86.
    session_id = body.session_id
    if not session_id:
        session = await get_orchestrator().create_session(
            user_id=user["uid"],
            company_config=company_config,
        )
        session_id = session.id

    # Decouple execution from HTTP lifecycle. Pillar 1 CRITICAL
    async def background_task():
        app_id = os.getenv("APP_NAME", "adk_company_manager")
        c_id = company_config.get("_company_id") if company_config else None
        app_name = f"{app_id}_company_{c_id}" if c_id else f"{app_id}_dante"

        # Rule 10 fix: Reset A2A recursion counters at the start of every new
        # user turn. Without this, an agent that legitimately calls a tool 5+
        # times across multiple turns hits the deadlock guard as a false positive.
        lock = FirestoreDistributedLock(lock_id=f"session_{session_id}")
        if not await lock.acquire():
            logger.warning("Concurrent execution blocked for session {session_id}")
            return
        try:
            try:
                _turn_session = await _session_service.get_session(
                    app_name=app_name, user_id=user["uid"], session_id=session_id
                )
                if _turn_session and _turn_session.state is not None:
                    _turn_session.state.pop("a2a_call_counts", None)
                    _turn_session.state["orchestration_status"] = "running"
                    
                    # --- ADK 2026 Governance: HITL Approval Detection ---
                    # Check if the human explicitly approved a pending action
                    msg_lower = body.message.lower().strip()
                    if msg_lower in ["yes", "approve", "approved", "authorize", "authorized", "go ahead", "do it"]:
                        _turn_session.state["app:hitl_approved"] = True
                    else:
                        # Clear the flag if the user sends a new instruction to prevent stale authorizations
                        _turn_session.state.pop("app:hitl_approved", None)
                        
                    await _session_service.update_session(_turn_session)
            except Exception as _a2a_err:
                logger.warning("Failed to reset session status: %s", _a2a_err)

            # 1. Run the agent orchestration (Internal 10-minute safety timeout handled by orchestrator)
            events = await get_orchestrator().run_agent(
                session_id=session_id,
                user_id=user["uid"],
                message=body.message,
                token=authorization,
                workspace_token=x_workspace_token,
                company_config=company_config,
                agent_configs=agent_configs,
                attachment=body.attachment,
            )

            logger.info("Agent run completed", session_id=session_id, event_count=len(events))

            # ---------------------------------------------------------
            # MEMORY SYSTEM (Priority 2): Reflection & Distillation
            # ---------------------------------------------------------
            try:
                company_id = company_config.get("_company_id", "system") if company_config else "system"
                
                # Compile transcript for distillation
                transcript_parts = [f"User: {body.message}"]
                for evt in (events or []):
                    if evt.content and evt.content.parts:
                        for part in evt.content.parts:
                            text = getattr(part, "text", "") or ""
                            if text:
                                agent_name = evt.author or "Agent"
                                transcript_parts.append(f"{agent_name}: {text}")
                
                transcript = "\n".join(transcript_parts)
                if len(transcript) > 50:
                    import google.genai
                    from google.genai import types
                    client = google.genai.Client(
                        vertexai=True, 
                        project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"), 
                        location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1")
                    )
                    
                    # A. Extract atomic facts (RAG)
                    reflection_prompt = f"Extract 1-5 atomic, long-term facts from this conversation. Return as JSON array of strings.\nCONVERSATION:\n{transcript}"
                    
                    try:
                        resp_facts = await client.aio.models.generate_content(
                            model=map_model_name(FACT_EXTRACTION_MODEL),
                            contents=reflection_prompt,
                            config=types.GenerateContentConfig(
                                response_mime_type="application/json",
                                response_schema={"type": "ARRAY", "items": {"type": "STRING"}}
                            )
                        )
                        
                        fact_texts = []
                        if resp_facts and resp_facts.text:
                            try:
                                fact_texts = json.loads(resp_facts.text)
                            except json.JSONDecodeError:
                                logger.warning("Failed to parse distilled facts JSON")
                        
                        if fact_texts and isinstance(fact_texts, list):
                            embed_resp = await client.aio.models.embed_content(
                                model=map_model_name(EMBEDDING_MODEL), 
                                contents=fact_texts
                            )
                            facts_to_save = [{
                                "text": text,
                                # BUG FIX: Use firestore.Vector for native vector search performance
                                "embedding": firestore.Vector(embed_resp.embeddings[i].values),
                                "confidence": 1.0,
                                "source_date": time.strftime("%Y-%m-%d"),
                                "createdAt": firestore.SERVER_TIMESTAMP,
                            } for i, text in enumerate(fact_texts)]
                            await _memory_service.add_facts(user["uid"], company_id, "ceo", facts_to_save)
                    except Exception as fact_err:
                        logger.warning("Fact distillation failed: %s", fact_err)

                    # B. Update rolling summary
                    try:
                        old_summary = await _memory_service.get_summary(user["uid"], company_id, "ceo")
                        summary_prompt = f"Update the rolling summary below with new info from the transcript. Keep it concise.\nOLD SUMMARY: {old_summary or 'None'}\nTRANSCRIPT:\n{transcript}"
                        
                        # Use native async aio instead of to_thread
                        resp_summary = await client.aio.models.generate_content(
                            model=map_model_name(SUMMARY_MODEL),
                            contents=summary_prompt
                        )
                        if resp_summary and resp_summary.text:
                            await _memory_service.update_summary(user["uid"], company_id, "ceo", resp_summary.text.strip())
                    except Exception as sum_err:
                        logger.warning("Summary update failed: %s", sum_err)

            except Exception as mem_err:
                logger.warning("Memory distillation failed: %s", mem_err)

            # ---------------------------------------------------------
            # PHASE 11: Swarm Sentiment & Drift Monitoring
            # ---------------------------------------------------------
            try:
                company_name = company_config.get("name", "Dante Virtual Company") if company_config else "Dante Virtual Company"
                # Trigger the async background task (fire and forget)
                drift_task = asyncio.create_task(
                    monitor_swarm_drift(
                        user_id=user["uid"],
                        company_id=company_id,
                        session_id=session_id,
                        events=events,
                        company_name=company_name
                    )
                )
                _active_tasks.add(drift_task)
                drift_task.add_done_callback(_active_tasks.discard)
            except Exception as drift_err:
                logger.warning("Failed to start swarm drift monitor: %s", drift_err)

        except Exception as e:
            logger.error("Background agent task failed", session_id=session_id, error=str(e), exc_info=True)
            try:
                fail_session = await _session_service.get_session(app_name=app_name, user_id=user["uid"], session_id=session_id)
                if fail_session and fail_session.state is not None:
                    fail_session.state["orchestration_status"] = "error"
                    fail_session.state["last_error"] = str(e)
                    await _session_service.update_session(fail_session)
            except Exception:
                pass
        finally:
            try:
                final_session = await _session_service.get_session(app_name=app_name, user_id=user["uid"], session_id=session_id)
                if final_session and final_session.state is not None:
                    if final_session.state.get("orchestration_status") == "running":
                        final_session.state["orchestration_status"] = "idle"
                        await _session_service.update_session(final_session)
            except Exception:
                pass
            _active_tasks.discard(asyncio.current_task())
            await lock.release()

    # Kick off the background task with a strict 5-minute timeout to prevent Ghost Task leaks
    async def timed_background_task():
        try:
            await asyncio.wait_for(background_task(), timeout=300.0)
        except asyncio.TimeoutError:
            logger.error("Background agent task forcefully killed after 5 minutes", session_id=session_id)
            
    task = asyncio.create_task(timed_background_task())
    _active_tasks.add(task)
    task.add_done_callback(_active_tasks.discard)

    # Rule 8 fix: return HTTP 202 Accepted (not 200) to signal decoupled execution.
    return JSONResponse(
        status_code=202,
        content={
            "status": "started",
            "sessionId": session_id,
            "message": "Agent execution started. Watch Firestore for real-time updates.",
        },
    )



# ------------------------------------------------------------------
# Usage / Cost Tracking — AUDIT FIX #6
# ------------------------------------------------------------------


@app.get("/api/usage")
async def get_usage(
    authorization: str | None = Header(None),
):
    """Get current day's usage and budget status for the user."""
    user = await _authenticate(authorization)
    usage = await _cost_tracker.get_usage(user["uid"])
    return usage


class BudgetRequest(BaseModel):
    dailyBudgetUsd: float

@app.post("/api/settings/budget")
async def update_budget(
    body: BudgetRequest,
    authorization: str | None = Header(None),
):
    """Update user's daily budget setting."""
    user = await _authenticate(authorization)
    def _write():
        doc_ref = _db.collection("users").document(user["uid"]).collection("profile").document("settings")
        doc_ref.set({"dailyBudgetUsd": body.dailyBudgetUsd}, merge=True)
    await asyncio.to_thread(_write)
    return {"status": "success", "dailyBudgetUsd": body.dailyBudgetUsd}


# ------------------------------------------------------------------
# Company Management
# ------------------------------------------------------------------


@app.post("/api/companies")
async def create_company(
    body: CreateCompanyRequest,
    authorization: str | None = Header(None),
):
    """Create a new virtual company."""
    user = await _authenticate(authorization)
    company_id = str(uuid.uuid4())

    def _write():
        # 1. Create company doc
        comp_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        comp_ref.set({
            "name": body.name,
            "business_plan": body.business_plan,
            "status": "active",
            "created_at": firestore.SERVER_TIMESTAMP,
            # BUG FIX: Use canonical model constants — not hardcoded "gemini-1.5-pro".
            # Without this, every new company gets a stale model ID in Firestore
            # that bypasses the entire config.py model catalog migration.
            "ceo_model": DEFAULT_CEO_MODEL,
            "ceo_temperature": 0.7
        })
        
        # 2. Create default CEO agent record
        comp_ref.collection("agents").document("ceo").set({
            "name": "ceo",
            "instruction": "Lead the company and orchestrate the team.",
            "description": "The CEO and master orchestrator of the company.",
            "model": DEFAULT_CEO_MODEL,
            "temperature": 0.7,
            "tools": ["web_browse", "search_company_brain", "search_company_memory", "google_search"],
            "created_at": firestore.SERVER_TIMESTAMP,
        })

    await asyncio.to_thread(_write)

    # 3. Trigger Foundation Ingestion in background
    if body.business_plan:
        ingest_task = asyncio.create_task(ingest_company_foundation(user["uid"], company_id, body.business_plan))
        _active_tasks.add(ingest_task)
        ingest_task.add_done_callback(_active_tasks.discard)

    return {"companyId": company_id, "name": body.name}


@app.get("/api/companies")
async def list_companies(
    authorization: str | None = Header(None),
):
    """List all companies for the current user."""
    user = await _authenticate(authorization)

    def _list():
        coll = (
            _db.collection("users")
            .document(user["uid"])
            .collection("companies")
            .where("status", "==", "active")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
        )
        companies_list = []
        for doc in coll.stream():
            data = doc.to_dict() or {}
            # Use denormalized agentCount field if available, fallback to 0. Issue #Optimization.
            data["agentCount"] = data.get("agentCount", 0)
            companies_list.append({"companyId": doc.id, **data})
        return companies_list

    companies = await asyncio.to_thread(_list)
    return {"companies": companies}


@app.get("/api/companies/{company_id}")
async def get_company(
    company_id: str,
    authorization: str | None = Header(None),
):
    """Get a specific company."""
    user = await _authenticate(authorization)
    config = await _load_company_config(user["uid"], company_id)
    if not config:
        raise HTTPException(status_code=404, detail="Company not found")
    return {"companyId": company_id, **config}


class UpdateCompanyRequest(BaseModel):
    name: str | None = None
    business_plan: str | None = None
    edges: list[dict[str, Any]] | None = None
    layout: list[dict[str, Any]] | None = None
    ceo_model: str | None = None
    ceo_temperature: float | None = None
    ceo_tools: list[str] | None = None
    ceo_instruction: str | None = None

@app.put("/api/companies/{company_id}")
async def update_company(
    company_id: str,
    body: UpdateCompanyRequest,
    authorization: str | None = Header(None),
):
    """Update a specific company."""
    user = await _authenticate(authorization)
    
    def _write():
        doc_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        updates = {"updated_at": firestore.SERVER_TIMESTAMP}
        if body.name is not None:
            updates["name"] = body.name
        if body.business_plan is not None:
            updates["business_plan"] = body.business_plan
        if body.edges is not None:
            updates["edges"] = body.edges
        if body.layout is not None:
            updates["layout"] = body.layout
        if body.ceo_model is not None:
            updates["ceo_model"] = body.ceo_model
        if body.ceo_temperature is not None:
            updates["ceo_temperature"] = body.ceo_temperature
        if body.ceo_tools is not None:
            updates["ceo_tools"] = body.ceo_tools
        if body.ceo_instruction is not None:
            updates["ceo_instruction"] = body.ceo_instruction
            
        doc_ref.set(updates, merge=True)

    await asyncio.to_thread(_write)
    return {"status": "success", "companyId": company_id}

@app.delete("/api/companies/{company_id}")
async def delete_company(company_id: str, authorization: str | None = Header(None)):
    """Delete a company and all its agents."""
    user = await _authenticate(authorization)
    def _delete():
        # Delete all agents in subcollection first
        agents_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id).collection("agents")
        for agent_doc in agents_ref.stream():
            agent_doc.reference.delete()
        # Then delete the company doc
        _db.collection("users").document(user["uid"]).collection("companies").document(company_id).delete()
    await asyncio.to_thread(_delete)
    return {"status": "deleted", "companyId": company_id}





@app.get("/api/companies/{company_id}/mcp")
async def get_company_mcps(company_id: str, authorization: str | None = Header(None)):
    """Fetch all installed MCP servers and available catalog for a company."""
    user = await _authenticate(authorization)
    def _fetch():
        from agents.tools.mcp_registry import AVAILABLE_MCPS
        doc_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            return {"installed": [], "available": AVAILABLE_MCPS}
        data = doc.to_dict() or {}
        return {"installed": data.get("installed_mcps", []), "available": AVAILABLE_MCPS}
    res = await asyncio.to_thread(_fetch)
    return {"mcpServers": res["installed"], "availableMcps": res["available"]}

class InstallMcpRequest(BaseModel):
    server_name: str

@app.post("/api/companies/{company_id}/mcp/install")
async def api_install_mcp(
    company_id: str,
    body: InstallMcpRequest,
    authorization: str | None = Header(None),
):
    user = await _authenticate(authorization)
    def _install():
        from agents.tools.mcp_registry import AVAILABLE_MCPS

        doc_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            # Return sentinel — raise HTTPException in async context below.
            return {"_error": 404, "detail": "Company not found"}

        data = doc.to_dict() or {}
        installed = data.get("installed_mcps", [])
        if any(m.get("name") == body.server_name for m in installed):
            return {"status": "already_installed", "mcpServers": installed}

        if body.server_name in AVAILABLE_MCPS:
            mcp_def = AVAILABLE_MCPS[body.server_name]
        else:
            # Allow custom manual additions
            pkg = body.server_name if "/" in body.server_name or body.server_name.startswith("@") else f"@modelcontextprotocol/server-{body.server_name}"
            mcp_def = {
                "command": "npx",
                "args": ["-y", pkg],
                "description": f"Custom MCP: {body.server_name}"
            }

        new_mcp = {
            "name": body.server_name,
            "command": mcp_def["command"],
            "args": mcp_def["args"],
            "description": mcp_def.get("description", "")
        }
        installed.append(new_mcp)
        doc_ref.update({"installed_mcps": installed})
        return {"status": "success", "mcpServers": installed}
    res = await asyncio.to_thread(_install)
    if "_error" in res:
        raise HTTPException(status_code=res["_error"], detail=res["detail"])
    return res

@app.post("/api/companies/{company_id}/mcp/uninstall")
async def api_uninstall_mcp(
    company_id: str,
    body: InstallMcpRequest,
    authorization: str | None = Header(None),
):
    user = await _authenticate(authorization)
    def _uninstall():
        doc_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            # Return sentinel — raise HTTPException in async context below.
            return {"_error": 404, "detail": "Company not found"}

        data = doc.to_dict() or {}
        installed = data.get("installed_mcps", [])
        new_installed = [m for m in installed if m.get("name") != body.server_name]
        doc_ref.update({"installed_mcps": new_installed})
        return {"status": "success", "mcpServers": new_installed}
    res = await asyncio.to_thread(_uninstall)
    if "_error" in res:
        raise HTTPException(status_code=res["_error"], detail=res["detail"])
    return res

# ------------------------------------------------------------------
# Agent Configuration
# ------------------------------------------------------------------


@app.get("/api/companies/{company_id}/costs")
async def get_company_costs(
    company_id: str,
    authorization: str | None = Header(None),
):
    """Retrieve token usage and costs for a company."""
    user = await _authenticate(authorization)
    
    # CostTracker.get_usage() returns today's per-user totals.
    # Future: Track per-company costs via a company_id dimension.
    usage = await _cost_tracker.get_usage(user["uid"])
    return {
        "total_input_tokens": usage.get("inputTokens", 0),
        "total_output_tokens": usage.get("outputTokens", 0),
        "total_cost_usd": usage.get("estimatedCostUsd", 0.0),
    }


@app.get("/api/companies/{company_id}/memory")
async def get_company_memory(
    company_id: str,
    authorization: str | None = Header(None),
):
    """Retrieve the rolling summary and distilled facts for a company."""
    user = await _authenticate(authorization)
    
    summary = await _memory_service.get_summary(user["uid"], company_id, "ceo")
    facts = await _memory_service.get_facts(user["uid"], company_id, "ceo", limit=50)
    
    # Format facts to match frontend expected camelCase keys
    formatted_facts = []
    for fact in (facts or []):
        formatted_facts.append({
            "text": fact.get("text", ""),
            "category": fact.get("category", "general"),
            "sourceDate": fact.get("source_date", ""),
            "createdAt": fact.get("createdAt", "")
        })
        
    return {
        "companyId": company_id,
        "summary": summary or "",
        "facts": formatted_facts
    }


@app.post("/api/companies/{company_id}/agents")
async def create_agent_config(
    company_id: str,
    body: AgentConfigRequest,
    authorization: str | None = Header(None),
):
    """Create an agent configuration for a company."""
    user = await _authenticate(authorization)
    agent_id = str(uuid.uuid4())

    # Sanitize name. Issue #61.
    safe_name = body.name.replace("-", "_").replace(" ", "_").replace(".", "_")
    if not safe_name.isidentifier():
        safe_name = f"agent_{safe_name}"

    def _write():
        batch = _db.batch()
        company_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        agent_ref = company_ref.collection("agents").document(agent_id)
        
        # 1. Create agent document
        batch.set(agent_ref, {
            "name": safe_name,
            "instruction": body.instruction,
            "description": body.description,
            "model": body.model or DEFAULT_WORKER_MODEL,
            "tools": body.tools,
            "temperature": body.temperature,
            "created_at": firestore.SERVER_TIMESTAMP,
        })
        
        # 2. Increment company-level agentCount. Issue #Optimization.
        batch.set(company_ref, {"agentCount": firestore.Increment(1)}, merge=True)
        
        batch.commit()

    await asyncio.to_thread(_write)

    return {"agentId": agent_id, "name": safe_name}


@app.put("/api/companies/{company_id}/agents/{agent_id}")
async def update_agent_config(
    company_id: str,
    agent_id: str,
    body: AgentConfigRequest,
    authorization: str | None = Header(None),
):
    """Update an existing agent configuration."""
    user = await _authenticate(authorization)

    # Sanitize name
    safe_name = body.name.replace("-", "_").replace(" ", "_").replace(".", "_")
    if not safe_name.isidentifier():
        safe_name = f"agent_{safe_name}"

    def _update():
        _db.collection("users").document(user["uid"]).collection(
            "companies"
        ).document(company_id).collection("agents").document(agent_id).update(
            {
                "name": safe_name,
                "instruction": body.instruction,
                "description": body.description,
                "model": body.model,
                "tools": body.tools,
                "temperature": body.temperature,
                "updated_at": firestore.SERVER_TIMESTAMP,
            }
        )

    await asyncio.to_thread(_update)
    return {"status": "updated", "agentId": agent_id}


@app.get("/api/companies/{company_id}/agents")
async def list_agent_configs(
    company_id: str,
    authorization: str | None = Header(None),
):
    """List all agents for a company."""
    user = await _authenticate(authorization)
    configs = await _load_agent_configs(user["uid"], company_id)
    return {"agents": configs}


@app.delete("/api/companies/{company_id}/agents/{agent_id}")
async def delete_agent_config(
    company_id: str,
    agent_id: str,
    authorization: str | None = Header(None),
):
    """Delete an agent configuration."""
    user = await _authenticate(authorization)
    
    def _delete():
        batch = _db.batch()
        company_ref = _db.collection("users").document(user["uid"]).collection("companies").document(company_id)
        agent_ref = company_ref.collection("agents").document(agent_id)
        
        batch.delete(agent_ref)
        # Decrement company-level agentCount. Issue #Optimization.
        batch.set(company_ref, {"agentCount": firestore.Increment(-1)}, merge=True)
        
        batch.commit()

    await asyncio.to_thread(_delete)
    return {"status": "deleted", "agentId": agent_id}



# ------------------------------------------------------------------
# Session Tagging — Item 2 Fix
# The ChatStream.tsx "Add Tag" button existed but had no backend.
# These routes persist tags on the Firestore session doc as a string
# array so sessions can be labelled, searched, and filtered.
# ------------------------------------------------------------------

class TagRequest(BaseModel):
    tag: str


@app.post("/api/sessions/{session_id}/tag")
async def add_session_tag(
    session_id: str,
    body: TagRequest,
    company_id: str | None = Query(None),
    authorization: str | None = Header(None),
):
    """Add a tag to a session. Creates the tags array if it doesn't exist."""
    user = await _authenticate(authorization)
    app_id = os.getenv("APP_NAME", "adk_company_manager")
    app_name = f"{app_id}_company_{company_id}" if company_id else f"{app_id}_dante"

    tag = body.tag.strip()[:50]  # Sanitize: max 50 chars per tag
    if not tag:
        raise HTTPException(status_code=400, detail="Tag cannot be empty")

    def _write():
        doc_ref = _db.collection(f"adk_sessions/{app_name}/sessions").document(session_id)
        doc = doc_ref.get()
        if not doc.exists:
            raise HTTPException(status_code=404, detail="Session not found")
        data = doc.to_dict() or {}
        # Verify ownership
        if data.get("userId") != user["uid"]:
            raise PermissionError("Forbidden")
        existing_tags = data.get("tags", [])
        if tag not in existing_tags:
            existing_tags.append(tag)
        doc_ref.update({
            "tags": existing_tags,
            "updatedAt": firestore.SERVER_TIMESTAMP,
        })
        return existing_tags

    try:
        tags = await asyncio.to_thread(_write)
        return {"status": "success", "sessionId": session_id, "tags": tags}
    except PermissionError:
        raise HTTPException(status_code=403, detail="Forbidden")


@app.delete("/api/sessions/{session_id}/tag/{tag}")
async def remove_session_tag(
    session_id: str,
    tag: str,
    company_id: str | None = Query(None),
    authorization: str | None = Header(None),
):
    """Remove a specific tag from a session."""
    user = await _authenticate(authorization)
    app_id = os.getenv("APP_NAME", "adk_company_manager")
    app_name = f"{app_id}_company_{company_id}" if company_id else f"{app_id}_dante"

    def _delete():
        doc_ref = _db.collection(f"adk_sessions/{app_name}/sessions").document(session_id)
        doc = doc_ref.get()
        if not doc.exists:
            raise HTTPException(status_code=404, detail="Session not found")
        data = doc.to_dict() or {}
        if data.get("userId") != user["uid"]:
            raise PermissionError("Forbidden")
        new_tags = [t for t in data.get("tags", []) if t != tag]
        doc_ref.update({"tags": new_tags, "updatedAt": firestore.SERVER_TIMESTAMP})
        return new_tags

    try:
        tags = await asyncio.to_thread(_delete)
        return {"status": "success", "sessionId": session_id, "tags": tags}
    except PermissionError:
        raise HTTPException(status_code=403, detail="Forbidden")


@app.get("/api/sessions/{session_id}/tags")
async def list_session_tags(
    session_id: str,
    company_id: str | None = Query(None),
    authorization: str | None = Header(None),
):
    """Get all tags for a session."""
    user = await _authenticate(authorization)
    app_id = os.getenv("APP_NAME", "adk_company_manager")
    app_name = f"{app_id}_company_{company_id}" if company_id else f"{app_id}_dante"

    def _read():
        doc = _db.collection(f"adk_sessions/{app_name}/sessions").document(session_id).get()
        if not doc.exists:
            return []
        data = doc.to_dict() or {}
        if data.get("userId") != user["uid"]:
            raise PermissionError("Forbidden")
        return data.get("tags", [])

    try:
        tags = await asyncio.to_thread(_read)
        return {"sessionId": session_id, "tags": tags}
    except PermissionError:
        raise HTTPException(status_code=403, detail="Forbidden")


# ------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------


async def _authenticate(authorization: str | None) -> dict[str, Any]:
    """Authenticate the request. Raises HTTPException on failure."""
    try:
        return await get_current_user(authorization)
    except ValueError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=403, detail=f"Authentication failed: {e}")


async def _load_company_config(user_id: str, company_id: str) -> dict[str, Any] | None:
    """Load company config from Firestore."""

    def _read():
        doc = (
            _db.collection("users")
            .document(user_id)
            .collection("companies")
            .document(company_id)
            .get()
        )
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        data["_company_id"] = doc.id
        return data

    return await asyncio.to_thread(_read)


async def _load_agent_configs(
    user_id: str, company_id: str
) -> list[dict[str, Any]]:
    """Load all agent configs for a company from Firestore."""

    def _read():
        coll = (
            _db.collection("users")
            .document(user_id)
            .collection("companies")
            .document(company_id)
            .collection("agents")
        )
        return [
            {"agentId": doc.id, **doc.to_dict()} for doc in coll.stream()
        ]

    return await asyncio.to_thread(_read)


# ------------------------------------------------------------------
# Error Handlers
# ------------------------------------------------------------------


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Global exception handler. Never expose stack traces in production."""
    logger.error(
        "Unhandled exception",
        path=request.url.path,
        method=request.method,
        error=str(exc),
        exc_info=True,
    )
    return JSONResponse(
        status_code=500,
        content={
            "error": "Internal server error",
            "detail": str(exc) if os.getenv("ENVIRONMENT") == "development" else None,
        },
    )



# ------------------------------------------------------------------
# Unified Model & Tool Registry — Bug #9 Fix
# Serves the canonical model list and pricing to the frontend so both
# sides always stay in sync without manual hardcoded duplication.
# ------------------------------------------------------------------

@app.get("/api/config/models")
async def get_model_config():
    """
    Return the canonical model catalogue and available tool IDs.

    Bug #9 Fix: Previously the frontend (AgentSidePanel.tsx) and backend
    (cost_tracker.py) each maintained independent, hardcoded lists that
    diverged silently. This endpoint is now the single source of truth —
    the frontend fetches it on mount and renders models/tools dynamically.

    No auth required — this is static configuration, not user data.
    """
    import inspect
    
    # Build the model list with pricing included so the frontend can show
    # cost estimates without making a second request.
    models = []
    for m in MODEL_CATALOG:
        m_copy = m.copy()
        m_copy["pricing"] = PRICING.get(m["id"])
        models.append(m_copy)

    # Build the tool list from GLOBAL_TOOL_MAP — auto-derived, always current
    tools = []
    for tool_id, tool_func in GLOBAL_TOOL_MAP.items():
        if tool_func is None:
            continue
        raw_doc = inspect.getdoc(tool_func) or "" if callable(tool_func) else ""
        tools.append({
            "id": tool_id,
            "label": tool_id.replace("_", " ").title(),
            "description": raw_doc.split("\n")[0].strip() or f"Execute {tool_id}",
        })

    return {
        "models": models,
        "tools": tools,
        "defaultCeoModel": DEFAULT_CEO_MODEL,
        "defaultWorkerModel": DEFAULT_WORKER_MODEL,
    }


@app.get("/api/agents/status")
async def agent_status(
    authorization: str | None = Header(None),
):
    """
    Verify Dante agent is ready and backend services are connected.
    Returns connectivity status for all critical services.
    """
    user = await _authenticate(authorization)
    
    # Check Firestore connectivity
    firestore_ok = False
    try:
        def _check_fs():
            _db.collection("_health").document("check").get()
            return True
        firestore_ok = await asyncio.to_thread(_check_fs)
    except Exception:
        pass
    
    # Check Gemini model availability
    model_ok = False
    model_name = DEFAULT_CEO_MODEL
    try:
        client = genai.Client(
            vertexai=True, 
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"), 
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1")
        )
        # AUDIT FIX: Real model probe. Issue #82.
        await asyncio.to_thread(
            client.models.generate_content,
            model=model_name,
            contents="health check",
            config=genai_types.GenerateContentConfig(max_output_tokens=1)
        )
        model_ok = True
    except Exception as e:
        logger.error("Model health probe failed", error=str(e))

    return {
        "status": "operational" if (firestore_ok and model_ok) else "degraded",
        "uid": user["uid"],
        "services": {
            "firestore": "connected" if firestore_ok else "error",
            "gemini_model": model_name,
            "gemini_available": model_ok,
            "session_service": "FirestoreSessionService",
            "memory_service": "FirestoreMemory",
        },
        "dante_agent": "ready",
    }



@app.post("/api/internal/reflect")
async def nightly_reflection(
    request: Request,
    authorization: str | None = Header(None),
):
    """
    Nightly Reflection endpoint — Pillar 4, Issue #40.

    Item 5 Fix: Handles company_id='all' (sent by deploy_cron.sh Cloud Scheduler).
    When company_id='all', fans out to ALL companies for ALL users.

    Authentication:
      - Normal calls: Firebase Bearer token (user-triggered manual reflection)
      - Cloud Scheduler calls: OIDC service account token (automated nightly run)
        The scheduler SA must have roles/run.invoker; its token is verified by
        Cloud Run's built-in OIDC validation BEFORE this handler runs.
        We accept scheduler calls by checking for the 'X-CloudScheduler' header
        which Google Cloud Scheduler always sets automatically.

    Rate limiting: 1-second pause between companies to avoid Vertex AI quota burst.
    """
    import json as _json
    from datetime import date

    # ── Auth: accept Firebase token OR Cloud Scheduler OIDC ──────────────────
    is_scheduler = request.headers.get("X-CloudScheduler") == "true"
    user_id: str | None = None

    if is_scheduler:
        # Cloud Run already validated the OIDC token. Trust the scheduler.
        logger.info("Nightly reflection triggered by Cloud Scheduler")
        user_id = None  # Fan-out mode: iterate all users
    else:
        # Manual trigger — require Firebase auth
        user = await _authenticate(authorization)
        user_id = user["uid"]

    body = await request.json() if "application/json" in request.headers.get("content-type", "") else {}
    company_id = body.get("company_id")

    # ── Resolve user/company list ─────────────────────────────────────────────
    async def _get_all_user_company_pairs() -> list[tuple[str, str]]:
        """Return [(user_id, company_id)] for all active companies (scheduler fan-out)."""
        def _scan():
            pairs = []
            users_ref = _db.collection("users")
            for user_doc in users_ref.stream():
                uid = user_doc.id
                companies_ref = users_ref.document(uid).collection("companies")
                for comp_doc in companies_ref.where("status", "==", "active").stream():
                    pairs.append((uid, comp_doc.id))
            return pairs
        return await asyncio.to_thread(_scan)

    if is_scheduler and company_id == "all":
        pairs = await _get_all_user_company_pairs()
    elif user_id and company_id and company_id != "all":
        pairs = [(user_id, company_id)]
    elif user_id and company_id == "all":
        # Manual fan-out for a single user
        def _list_user_companies():
            return [
                (user_id, doc.id)
                for doc in _db.collection("users").document(user_id)
                .collection("companies").where("status", "==", "active").stream()
            ]
        pairs = await asyncio.to_thread(_list_user_companies)
    else:
        raise HTTPException(status_code=400, detail="company_id is required")

    if not pairs:
        return {"status": "skipped", "reason": "no active companies found"}

    # ── Reflection helper (single company) ───────────────────────────────────
    async def _reflect_one(uid: str, cid: str) -> dict:
        messages = await _memory_service.get_messages(uid, cid, "ceo", limit=100)
        if not messages:
            return {"company_id": cid, "status": "skipped", "reason": "no messages"}

        chat_log = "\n".join(
            f"{m.get('role', 'unknown')}: {m.get('content', '')}" for m in messages
        )

        try:
            client = genai.Client(
                vertexai=True,
                project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"),
                location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
            )

            reflection_prompt = (
                "You are a memory distillation system. Review the following conversation "
                "and extract ONLY hard facts, learned rules, agent capabilities, and architectural decisions.\n"
                "PRIORITY: Identify which agents are best at specific tasks and how the swarm reporting structure is evolving.\n"
                "Do NOT include greetings, pleasantries, or trivial exchanges.\n\n"
                'Output each fact as a JSON array of objects with keys: "text", '
                '"category" (one of: preference, rule, fact, decision, swarm_capability), "confidence" (0.0-1.0).\n\n'
                f"Conversation:\n{chat_log}\n\nRespond with ONLY the JSON array, nothing else."
            )

            response = await asyncio.to_thread(
                client.models.generate_content,
                model=DEFAULT_WORKER_MODEL,
                contents=reflection_prompt,
            )

            response_text = (response.text or "").strip()
            if response_text.startswith("```"):
                response_text = response_text.split("\n", 1)[1].rsplit("```", 1)[0].strip()

            facts = _json.loads(response_text) if response_text else []

            if isinstance(facts, list) and facts:
                today = str(date.today())

                # BUG #12 FIX: Generate embedding vectors BEFORE saving.
                # Without embeddings, facts are invisible to find_nearest()
                # in rag_tools.py's search_company_memory_tool.
                fact_texts = [f.get("text", "") if isinstance(f, dict) else str(f) for f in facts]
                fact_texts = [t for t in fact_texts if t]  # drop empties

                embeddings_map: list[list[float]] = []
                if fact_texts:
                    try:
                        embed_resp = await asyncio.to_thread(
                            client.models.embed_content,
                            model=map_model_name(EMBEDDING_MODEL),
                            contents=fact_texts,
                        )
                        embeddings_map = [e.values for e in embed_resp.embeddings]
                    except Exception as embed_err:
                        logger.warning("Reflection embedding failed (facts saved without vectors): %s", embed_err)

                for i, fact in enumerate(facts):
                    if isinstance(fact, str):
                        fact = {"text": fact}
                        facts[i] = fact
                    fact["source_date"] = today
                    fact["createdAt"] = firestore.SERVER_TIMESTAMP
                    if i < len(embeddings_map):
                        fact["embedding"] = firestore.Vector(embeddings_map[i])

                await _memory_service.add_facts(uid, cid, "ceo", facts)

                summary_prompt = (
                    "Summarize the key takeaways from this conversation in 2-3 sentences.\n"
                    "Focus on decisions made, tasks assigned, and important context for future sessions.\n\n"
                    f"Conversation:\n{chat_log}"
                )
                summary_response = await asyncio.to_thread(
                    client.models.generate_content,
                    model=DEFAULT_WORKER_MODEL,
                    contents=summary_prompt,
                )
                if summary_response.text:
                    await _memory_service.update_summary(uid, cid, "ceo", summary_response.text.strip())

                return {"company_id": cid, "status": "success", "facts_extracted": len(facts)}

            return {"company_id": cid, "status": "success", "facts_extracted": 0}

        except Exception as e:
            logger.error("Reflection failed for company %s: %s", cid, e, exc_info=True)
            return {"company_id": cid, "status": "error", "error": str(e)}

    # ── Fan-out execution with bounded concurrency ─────────────────────────
    # BUG #11 FIX: Sequential fan-out was O(n) in time. For 50 companies
    # that's ~50 min. Bounded concurrency with Semaphore(5) cuts to ~10 min
    # while still respecting Vertex AI rate limits.
    _REFLECT_CONCURRENCY = 5

    async def _reflect_with_limit(sem: asyncio.Semaphore, uid: str, cid: str) -> dict:
        async with sem:
            result = await _reflect_one(uid, cid)
            await asyncio.sleep(1)  # Rate-limit per completion
            return result

    sem = asyncio.Semaphore(_REFLECT_CONCURRENCY)
    results = await asyncio.gather(
        *[_reflect_with_limit(sem, uid, cid) for uid, cid in pairs]
    )

    total_facts = sum(r.get("facts_extracted", 0) for r in results if r.get("status") == "success")
    errors = [r for r in results if r.get("status") == "error"]

    logger.info(
        "Nightly reflection complete: %d companies, %d facts, %d errors",
        len(results), total_facts, len(errors),
    )

    return {
        "status": "success" if not errors else "partial",
        "companies_processed": len(results),
        "total_facts_extracted": total_facts,
        "errors": len(errors),
        "results": results,
    }


@app.post("/api/agents/refine-instruction")
async def refine_instruction(
    body: RefineInstructionRequest,
    authorization: str | None = Header(None)
):
    """Refine agent instructions using Gemini."""
    user = await _authenticate(authorization)
    
    def _call_genai():
        client = genai.Client(
            vertexai=True, 
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"), 
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1")
        )
        prompt = f"Refine this system instruction for an AI agent named '{body.role}'. Make it highly specific, deterministic, and clear. Current instruction:\n{body.instruction}"
        model_name = map_model_name(body.model, DEFAULT_WORKER_MODEL)

        resp = client.models.generate_content(
            model=model_name,
            contents=prompt,
            # BUG FIX: Use the module-level alias `genai_types`.
            config=genai_types.GenerateContentConfig(temperature=0.4)
        )
        return resp.text

    try:
        refined = await asyncio.to_thread(_call_genai)
        return {"refined": refined}
    except Exception as e:
        logger.error("Instruction refinement failed", error=str(e), exc_info=True)
        raise HTTPException(status_code=500, detail=f"Refinement failed: {str(e)}")

