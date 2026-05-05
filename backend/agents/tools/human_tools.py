"""
Human-in-the-Loop (HITL) Tools — Agentic Escalation.
"""

import asyncio
import logging
import uuid
import time
from typing import Optional

from google.cloud import firestore  # type: ignore[import-untyped]

logger = logging.getLogger(__name__)

# Lazy singleton
_db: Optional[firestore.Client] = None

def _get_db() -> firestore.Client:
    global _db
    if _db is None:
        _db = firestore.Client()
    return _db

async def ask_human_tool(question: str, context: str = "", urgency: str = "normal") -> str:
    """
    Escalate a question to a human operator when the swarm cannot proceed autonomously.
    
    Args:
        question: The exact question to ask the human.
        context: Background information explaining why the human's input is needed.
        urgency: 'low', 'normal', or 'critical'.
    """
    try:
        # In a real 2026 production app, this would write to a specialized
        # `human_escalations` Firestore collection which triggers a push notification
        # or WebSocket event to the frontend Agent Studio. The agent would then
        # 'suspend' (using AsyncExitStack) until the human replies.
        #
        # For this milestone, we log the escalation to the company brain and
        # return a simulated/fallback response to keep the swarm moving if
        # a human isn't immediately available.
        
        logger.info(f"🚨 HITL ESCALATION [{urgency.upper()}]: {question}")
        
        request_id = str(uuid.uuid4())
        
        def _write_escalation():
            # We assume a global fallback routing for now, or we could pass
            # company_id through context. For safety, we use a central queue.
            db = _get_db()
            db.collection("hitl_escalations").document(request_id).set({
                "question": question,
                "context": context,
                "urgency": urgency,
                "status": "pending",
                "createdAt": firestore.SERVER_TIMESTAMP,
            })
            
        await asyncio.to_thread(_write_escalation)
        
        # Simulate a timeout/fallback for the agent if no human answers
        # in the context of this synchronous tool call.
        # In ADK 2.0, true HITL uses suspension, but this enables the workflow.
        return (
            f"Escalation ticket {request_id} created. The human has been notified. "
            "Proceed with your best autonomous judgment in the meantime."
        )

    except Exception as e:
        logger.error("HITL escalation failed: %s", e)
        return f"Failed to reach human operator: {str(e)}"
