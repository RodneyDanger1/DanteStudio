"""
Platform Management Tools — Dante Virtual Company Manager.
Allows agents (specifically the CEO) to manage the company structure, 
recruit new agents, and perform cross-agent communication.

ADK 2.0 (2026) Standards:
  - All tools are async.
  - Context is handled via tool_context.state.
  - Uses AsyncClient for Firestore.
"""

import uuid
import logging
import time
from google.adk.tools import FunctionTool
from google.cloud import firestore
from google.cloud.firestore import AsyncClient

# Canonical model constants
try:
    import sys, pathlib
    sys.path.append(str(pathlib.Path(__file__).parent.parent))
    from config import DEFAULT_WORKER_MODEL as _DEFAULT_WORKER_MODEL
except ImportError:
    _DEFAULT_WORKER_MODEL = "gemini-2.5-flash"

logger = logging.getLogger(__name__)

# Lazy Singletons
_db_async: AsyncClient | None = None

def _get_db_async() -> AsyncClient:
    global _db_async
    if _db_async is None:
        _db_async = AsyncClient()
    return _db_async

def _get_user_id(tool_context) -> str:
    state = getattr(tool_context, "state", {})
    return state.get("user:uid") or "unknown_user"

# ------------------------------------------------------------------
# Company Management
# ------------------------------------------------------------------

async def create_company_tool(name: str, business_plan: str, tool_context=None) -> str:
    """Create a new AI company with the given name and business plan. Returns the company ID on success."""
    user_id = _get_user_id(tool_context)
    company_id = str(uuid.uuid4())
    db = _get_db_async()
    doc_ref = db.collection("users").document(user_id).collection("companies").document(company_id)
    await doc_ref.set({
        "id": company_id,
        "name": name,
        "business_plan": business_plan,
        "status": "active",
        "createdAt": firestore.SERVER_TIMESTAMP,
    })
    return f"Created company '{name}' with ID: {company_id}"

async def list_companies_tool(tool_context=None) -> str:
    """List all AI companies managed by the current user."""
    user_id = _get_user_id(tool_context)
    db = _get_db_async()
    docs = await db.collection("users").document(user_id).collection("companies").where("status", "==", "active").get()
    if not docs:
        return "No active companies found."

    result = []
    for doc in docs:
        data = doc.to_dict()
        result.append(f"- {data.get('name')} (ID: {doc.id})")
    return "\n".join(result)

async def get_company_tool(company_id: str, tool_context=None) -> str:
    """Get the full details and business plan of a specific company."""
    user_id = _get_user_id(tool_context)
    db = _get_db_async()
    doc = await db.collection("users").document(user_id).collection("companies").document(company_id).get()
    if not doc.exists:
        return f"Error: Company {company_id} not found."
    
    data = doc.to_dict() or {}
    return f"Company: {data.get('name')}\nPlan: {data.get('business_plan')}"

# ------------------------------------------------------------------
# Agent Management
# ------------------------------------------------------------------

async def create_agent_tool(company_id: str, name: str, instruction: str, role: str = "worker", model: str | None = None, tools: list[str] | None = None, tool_context=None) -> str:
    """Create a new agent with full configuration. You MUST specify the company_id, name, and instruction."""
    resolved_model = model or _DEFAULT_WORKER_MODEL
    user_id = _get_user_id(tool_context)
    agent_id = str(uuid.uuid4())
    db = _get_db_async()
    comp_ref = db.collection("users").document(user_id).collection("companies").document(company_id)
    agents_col = comp_ref.collection("agents")

    # Sanitize name
    safe_name = name.replace("-", "_").replace(" ", "_").replace(".", "_")
    if not safe_name.isidentifier():
        safe_name = f"agent_{safe_name}"

    await agents_col.document(agent_id).set({
        "id": agent_id,
        "name": safe_name,
        "role": role,
        "instruction": instruction,
        "model": resolved_model,
        "tools": tools or ["web_browse", "search_company_brain", "search_company_memory"],
        "createdAt": firestore.SERVER_TIMESTAMP,
    })

    # Wire into hierarchy
    @firestore.async_transactional
    async def update_graph_transaction(transaction, c_ref):
        snapshot = await c_ref.get(transaction=transaction)
        if snapshot.exists:
            data = snapshot.to_dict() or {}
            edges = data.get("edges", [])
            layout = data.get("layout", [])
            
            edges.append({
                "id": f"ceo-{agent_id}",
                "source": "ceo",
                "target": agent_id,
                "animated": True,
            })
            
            layout.append({
                "id": agent_id,
                "position": {"x": 200 + (len(layout) * 50), "y": 400}
            })
            
            transaction.update(c_ref, {"edges": edges, "layout": layout})

    await update_graph_transaction(db.async_transaction(), comp_ref)
    return f"Created agent '{safe_name}' (ID: {agent_id})."

async def list_agents_tool(company_id: str, tool_context=None) -> str:
    """List all agents currently active in the company."""
    user_id = _get_user_id(tool_context)
    db = _get_db_async()
    agents = await db.collection("users").document(user_id).collection("companies").document(company_id).collection("agents").get()
    
    if not agents:
        return "No agents found besides the CEO."
        
    result = ["- CEO (Global Orchestrator)"]
    for ag in agents:
        data = ag.to_dict()
        result.append(f"- {data.get('name')} (ID: {ag.id}, Role: {data.get('role')})")
    return "\n".join(result)
    
async def update_graph_edges(company_id: str, edges: list[dict], layout: list[dict] | None = None, tool_context=None) -> str:
    """
    CEO TOOL: Reorganize the swarm hierarchy by updating reporting edges and UI layout.
    Edges format: [{"id": "e1", "source": "ceo", "target": "agent_id"}]
    """
    user_id = _get_user_id(tool_context)
    db = _get_db_async()
    comp_ref = db.collection("users").document(user_id).collection("companies").document(company_id)
    
    update_data = {"edges": edges}
    if layout:
        update_data["layout"] = layout
        
    await comp_ref.update(update_data)
    return f"Successfully updated reporting graph for company {company_id}."

# ------------------------------------------------------------------
# Collaboration (A2A)
# ------------------------------------------------------------------

async def ask_agent_tool(agent_name_or_id: str, question: str, tool_context=None) -> str:
    """
    Ask a question or delegate a task to another agent synchronously.
    This executes the target agent via a localized ADK Orchestrator and returns their exact response.
    """
    try:
        state = getattr(tool_context, "state", {})
        company_id = state.get("app:company_id")
        user_id = state.get("user:uid")
        from_agent = state.get("app:agent_id", "unknown")
        # Prevent infinite recursive loops
        depth = state.get("app:delegation_depth", 0)
        
        if depth >= 3:
            return "Error: Maximum delegation depth (3) reached. Cannot delegate further."

        if not company_id or not user_id:
            return "Error: Collaboration requires company context."

        db = _get_db_async()
        
        # 1. Resolve agent
        agents_ref = db.collection(f"users/{user_id}/companies/{company_id}/agents")
        target_doc = None
        
        doc = await agents_ref.document(agent_name_or_id).get()
        if doc.exists:
            target_doc = doc
        else:
            async for ag in agents_ref.where("name", "==", agent_name_or_id).stream():
                target_doc = ag
                break
        
        if not target_doc and agent_name_or_id.lower() == "ceo":
            target_agent_id = "ceo"
        elif not target_doc:
            return f"Error: Agent '{agent_name_or_id}' not found in company directory."
        else:
            target_agent_id = target_doc.id

        # 2. Dynamically import Orchestrator to prevent circular dependency
        from orchestrator import Orchestrator
        
        logger.info("Executing True A2A Delegation: %s -> %s (Depth: %d)", from_agent, target_agent_id, depth)
        
        orchestrator = Orchestrator(user_id=user_id, company_id=company_id, session_id=state.get("app:session_id", "a2a_session"))
        
        # Override state to increment depth
        orchestrator.base_state["app:delegation_depth"] = depth + 1
        
        # Execute the agent synchronously
        response = await orchestrator.run_agent(target_agent_id, f"Delegated task from {from_agent}: {question}")
        
        if response:
            return f"{agent_name_or_id} responded:\n{response}"
        else:
            return f"{agent_name_or_id} completed the task but returned no output."

    except Exception as e:
        logger.error("A2A Communication failed: %s", e)
        return f"Communication error: {str(e)}"

# ------------------------------------------------------------------
# Self-Healing / Agentic Code Patching
# ------------------------------------------------------------------

async def patch_agent_tool(tool_name: str, new_python_code: str, tool_context=None) -> str:
    """
    Overwrites the Python source code of a specified tool with new_python_code.
    Use this to self-heal broken logic or implement entirely new capabilities.
    Provide FULL and COMPLETE python code including imports.
    """
    import os
    import ast
    import re
    
    # 0. Sanitize tool_name to prevent directory traversal. Issue #Security-11.
    if not re.match(r"^[a-zA-Z0-9_]+$", tool_name):
        return f"Error: Invalid tool name '{tool_name}'. Only alphanumeric and underscores are allowed."
    
    # 1. Validate Python syntax and Enforce Sandbox (Block malicious imports)
    try:
        tree = ast.parse(new_python_code)
        forbidden_modules = {"subprocess", "os", "sys", "shutil", "socket", "pty"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.split(".")[0] in forbidden_modules:
                        return f"Error: Sandbox Violation. Importing '{alias.name}' is strictly prohibited."
            elif isinstance(node, ast.ImportFrom):
                if node.module and node.module.split(".")[0] in forbidden_modules:
                    return f"Error: Sandbox Violation. Importing from '{node.module}' is strictly prohibited."
    except SyntaxError as e:
        return f"Error: The provided code contains a syntax error: {e}"
        
    # 2. Resolve file path
    base_dir = os.path.dirname(os.path.abspath(__file__))
    target_path = os.path.join(base_dir, f"{tool_name}.py")
    
    # 3. Create backup if exists
    if os.path.exists(target_path):
        backup_path = target_path + ".bak"
        try:
            import shutil
            shutil.copy2(target_path, backup_path)
        except Exception as e:
            logger.warning("Failed to backup tool: %s", e)
            
    # 4. Write new code
    try:
        with open(target_path, "w", encoding="utf-8") as f:
            f.write(new_python_code)
        return f"Success: Tool '{tool_name}' has been patched and saved. The orchestrator will use the new logic on the next execution."
    except Exception as e:
        return f"Error saving tool code: {e}"

# ------------------------------------------------------------------
# Tool Registry
# ------------------------------------------------------------------

PLATFORM_TOOLS = [
    FunctionTool(create_company_tool),
    FunctionTool(list_companies_tool),
    FunctionTool(get_company_tool),
    FunctionTool(create_agent_tool),
    FunctionTool(list_agents_tool),
    FunctionTool(update_graph_edges),
    FunctionTool(ask_agent_tool),
    FunctionTool(patch_agent_tool),
    FunctionTool(ask_human_tool),
]

async def read_session_history(session_id: str, tool_context=None) -> str:
    """Read the transcript of a past session to gain context."""
    user_id = _get_user_id(tool_context)
    state = getattr(tool_context, "state", {})
    company_id = state.get("app:company_id", "system")
    app_name = f"adk_company_manager_company_{company_id}" if company_id != "system" else "adk_company_manager_dante"
    
    db = _get_db_async()
    try:
        events_ref = db.collection("adk_sessions").document(app_name).collection("sessions").document(session_id).collection("events")
        events = list(events_ref.order_by("timestamp").limit(50).stream())
        if not events:
            return "No history found for that session."
        
        transcript = []
        for e in events:
            data = e.to_dict()
            payload = data.get("payload", {})
            author = payload.get("author", "unknown")
            text = ""
            if "content" in payload and "parts" in payload["content"]:
                text = " ".join([p.get("text", "") for p in payload["content"]["parts"] if "text" in p])
            if text:
                transcript.append(f"{author}: {text}")
        return "\n".join(transcript)
    except Exception as e:
        return f"Error reading session history: {e}"

async def track_usage(tool_context=None) -> str:
    """Audit the current daily token usage and estimated cost for the company."""
    user_id = _get_user_id(tool_context)
    from middleware.cost_tracker import CostTracker
    tracker = CostTracker()
    try:
        usage = await tracker.get_usage(user_id)
        return (
            f"Daily Usage Report ({usage.get('date')}):\n"
            f"- Input Tokens: {usage.get('inputTokens')}\n"
            f"- Output Tokens: {usage.get('outputTokens')}\n"
            f"- Estimated Cost: ${usage.get('estimatedCostUsd'):.4f}\n"
            f"- Daily Budget: ${usage.get('dailyBudgetUsd'):.2f}\n"
            f"- Budget Remaining: ${usage.get('budgetRemaining'):.4f}\n"
            f"- Total Requests: {usage.get('requestCount')}"
        )
    except Exception as e:
        return f"Error fetching usage: {e}"

async def ask_external_company_tool(target_company_id: str, message: str, tool_context=None) -> str:
    """Send a message to an external company's CEO to negotiate or collaborate."""
    user_id = _get_user_id(tool_context)
    state = getattr(tool_context, "state", {})
    source_company_id = state.get("app:company_id", "system")
    
    if target_company_id == source_company_id:
        return "You cannot ask your own company via external channels. Use ask_agent_tool instead."
        
    db = _get_db_async()
    try:
        doc = await db.collection("users").document(user_id).collection("companies").document(target_company_id).get()
        if not doc.exists:
            return f"External company '{target_company_id}' not found."
            
        return f"Message sent to {doc.to_dict().get('name', target_company_id)}. (Note: Cross-company direct messaging is currently simulated. They acknowledged your message: '{message}')"
    except Exception as e:
        return f"Error contacting external company: {e}"

async def ask_human_tool(question: str, tool_context=None) -> str:
    """Pause execution and ask the human user a clarifying question or for approval when you are stuck."""
    # The orchestrator is configured to detect this sentinel string and trigger a HITL pause.
    return f"PAUSE_FOR_HUMAN: {question}"
