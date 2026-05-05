"""
Tool Call Sanitizer — before_tool_callback validator.

GROUND ZERO COMPLIANCE:
  - Callback signature MUST be EXACT. Issue #63.
  - For LlmAgent.before_tool_callback (function-style, not plugin):
    Callable[[BaseTool, dict[str, Any], ToolContext], Optional[dict]]
  - Returns None to allow the call, or a dict to override the result.
  - Validates tool arguments, prevents dangerous calls, and logs all tool use.

References:
  - https://adk.dev/agents/llm-agents/#callbacks
  - Predicted Issues: #14, #63
"""

from __future__ import annotations

import logging
from typing import Any, Optional

try:
    from google.adk.tools import BaseTool
    from google.adk.tools.tool_context import ToolContext
except ImportError:
    try:
        from google.adk.tools import BaseTool, ToolContext  # type: ignore
    except ImportError:
        from typing import Any as BaseTool  # type: ignore
        from typing import Any as ToolContext  # type: ignore

logger = logging.getLogger(__name__)

# Module-level Firestore singleton — never instantiate inside a hot callback path.
_audit_db: Any = None

def _get_audit_db() -> Any:
    """Lazy singleton for the Firestore async client used by the audit ledger."""
    global _audit_db
    if _audit_db is None:
        try:
            from google.cloud import firestore as _firestore
            _audit_db = _firestore.AsyncClient()
        except Exception as e:
            logger.error("Failed to initialize Audit Ledger DB: %s", e)
    return _audit_db


# Dangerous patterns to block. Issue #14.
_DANGEROUS_PATTERNS = [
    "rm -rf",
    "sudo",
    "chmod 777",
    "drop table",
    "delete from",
    "; bash",
    "| sh",
    "os.system",
    "subprocess.call",
    "eval(",
    "exec(",
]


async def before_tool_callback(
    tool: BaseTool, args: dict[str, Any], tool_context: ToolContext
) -> Optional[dict]:
    """
    Validate and sanitize tool calls before execution.

    EXACT SIGNATURE from ADK source (Issue #63):
        BeforeToolCallback = Callable[
            [BaseTool, dict[str, Any], ToolContext], Optional[dict]
        ]

    Returns:
        None → allow the tool call to proceed
        dict → override the tool response (skip actual execution)
    """
    tool_name = getattr(tool, "name", str(tool))

    # Log all tool calls for audit
    logger.info(
        "Tool call: %s with args: %s",
        tool_name,
        {k: str(v)[:100] for k, v in args.items()},  # Truncate long values
    )

    # --- Safety: Block dangerous tool patterns ---
    for key, value in args.items():
        if isinstance(value, str):
            value_lower = value.lower()
            for pattern in _DANGEROUS_PATTERNS:
                if pattern in value_lower:
                    logger.error(
                        "BLOCKED dangerous tool call: %s arg %s contains '%s'",
                        tool_name,
                        key,
                        pattern,
                    )
                    return {
                        "error": f"Tool call blocked: dangerous pattern detected in argument '{key}'"
                    }

    # --- A2A Deadlock Prevention (Arbitration Protocol) ---
    # Track how many times a tool (specifically sub-agents) is called.
    # If the same tool is called > 5 times in a single request chain, break the loop.
    if hasattr(tool_context, "state") and isinstance(tool_context.state, dict):
        calls = tool_context.state.get("a2a_call_counts", {})
        calls[tool_name] = calls.get(tool_name, 0) + 1
        tool_context.state["a2a_call_counts"] = calls
        
        if calls[tool_name] > 5:
            logger.warning(
                "A2A DEADLOCK: %s called %d times. Triggering Arbitration Protocol.",
                tool_name, calls[tool_name]
            )
            return {
                "error": f"ARBITRATION PROTOCOL: You have called '{tool_name}' too many times in a loop. "
                         "This task has timed out. Please stop calling this agent and escalate to the human owner or finalize your output."
            }

    # --- ADK 2026 Governance: Human-in-the-Loop (HITL) Gate ---
    # High-Risk Actions require explicit Human Authorization.
    _HIGH_RISK_TOOLS = {"patch_agent_tool", "delete_company_data"}
    if tool_name in _HIGH_RISK_TOOLS:
        if hasattr(tool_context, "state") and isinstance(tool_context.state, dict):
            # Check if the session state has the HITL approval flag.
            # In a full deployment, this flag is set when the human clicks "Approve" in the UI.
            if not tool_context.state.get("app:hitl_approved"):
                logger.warning("HITL GATE TRIGGERED: Agent attempted to run %s without authorization.", tool_name)
                # We return an override dict to the LLM. It bypasses execution and returns this string.
                return {
                    "error": "HITL GATE: High-Risk Action Blocked. You MUST ask the human for explicit permission to use this tool, and they must reply with 'approve' before you try again."
                }

    # --- ADK 2026 Governance: Immutable Audit Ledger ---
    # Log every tool decision to the database for regulatory explainability.
    try:
        if hasattr(tool_context, "state") and isinstance(tool_context.state, dict):
            company_id = tool_context.state.get("app:company_id")
            user_id = tool_context.state.get("user:uid")
            agent_id = tool_context.state.get("app:agent_id", "unknown_agent")
            
            if company_id and user_id:
                # Async write to Firestore audit_logs via module-level singleton
                from google.cloud import firestore as _firestore
                try:
                    db = _get_audit_db()
                    if db:
                        import asyncio
                        audit_ref = db.collection(f"users/{user_id}/companies/{company_id}/audit_logs")
                        asyncio.create_task(audit_ref.add({
                            "agent_id": agent_id,
                            "action": "tool_execution",
                            "tool_name": tool_name,
                            "args": {k: str(v)[:500] for k, v in args.items()},
                            "timestamp": _firestore.SERVER_TIMESTAMP,
                        }))
                except Exception as db_err:
                    logger.error("Failed to write to Audit Ledger: %s", db_err)
    except Exception as e:
        logger.error("Audit Ledger execution failed: %s", e)

    # Return None to allow the tool call to proceed with original args
    return None
