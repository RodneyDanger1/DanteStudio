"""
Firestore Long-Term Memory — Read/Write for agent memory persistence.

Manages rolling summaries, distilled facts, and paginated message history
stored in Firestore subcollections under each agent's memory path.

Storage layout:
    users/{userId}/companies/{companyId}/agents/{agentId}/memory/
        summary   → Rolling context summary document
        facts/    → Subcollection of distilled semantic facts
        messages/ → Paginated subcollection of raw chat logs
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from typing import Any

from google.cloud import firestore  # type: ignore[import-untyped]
from google.cloud.firestore_v1.vector import Vector

logger = logging.getLogger(__name__)


class FirestoreMemory:
    """Long-term memory service backed by Firestore."""

    def __init__(self, db: firestore.Client | None = None) -> None:
        self._db = db or firestore.Client()

    def _memory_path(
        self, user_id: str, company_id: str, agent_id: str
    ) -> str:
        return (
            f"users/{user_id}/companies/{company_id}"
            f"/agents/{agent_id}/memory"
        )

    # ------------------------------------------------------------------
    # Rolling Summary
    # ------------------------------------------------------------------

    async def get_summary(
        self, user_id: str, company_id: str, agent_id: str
    ) -> str | None:
        """Get the rolling context summary for an agent."""

        def _read():
            path = self._memory_path(user_id, company_id, agent_id)
            doc = self._db.document(f"{path}/summary").get()
            if doc.exists:
                data = doc.to_dict()
                return data.get("text", "") if data else None
            return None

        return await asyncio.to_thread(_read)

    async def update_summary(
        self, user_id: str, company_id: str, agent_id: str, summary_text: str
    ) -> None:
        """Update the rolling context summary."""

        def _write():
            path = self._memory_path(user_id, company_id, agent_id)
            self._db.document(f"{path}/summary").set(
                {
                    "text": summary_text,
                    "updatedAt": firestore.SERVER_TIMESTAMP,
                },
                merge=True,
            )

        await asyncio.to_thread(_write)

    # ------------------------------------------------------------------
    # Distilled Facts (from Nightly Reflection)
    # ------------------------------------------------------------------

    async def add_facts(
        self,
        user_id: str,
        company_id: str,
        agent_id: str,
        facts: list[dict[str, Any]],
    ) -> None:
        """
        Add distilled facts from Nightly Reflection.
        Batch writes chunked to ≤450 (Issue #60, #99).
        """

        def _write():
            path = self._memory_path(user_id, company_id, agent_id)
            facts_coll = self._db.collection(f"{path}/facts")

            # Chunk batch writes. Issue #60.
            chunk_size = 450
            for i in range(0, len(facts), chunk_size):
                chunk = facts[i : i + chunk_size]
                batch = self._db.batch()
                for fact in chunk:
                    doc_ref = facts_coll.document(str(uuid.uuid4()))
                    batch.set(
                        doc_ref,
                        {
                            "text": fact.get("text", ""),
                            # CRITICAL: Must store as Vector() — plain lists are NOT
                            # queryable by find_nearest(). Firestore silently ignores
                            # array fields in vector search queries.
                            "embedding": Vector(fact["embedding"]) if fact.get("embedding") else firestore.DELETE_FIELD,
                            "category": fact.get("category", "general"),
                            "confidence": fact.get("confidence", 1.0),
                            "source_date": fact.get("source_date", ""),
                            "createdAt": firestore.SERVER_TIMESTAMP,
                        },
                    )
                batch.commit()

        await asyncio.to_thread(_write)
        logger.info(
            "Added %d facts for agent %s", len(facts), agent_id
        )

    async def get_facts(
        self,
        user_id: str,
        company_id: str,
        agent_id: str,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """Retrieve recent distilled facts."""

        def _read():
            path = self._memory_path(user_id, company_id, agent_id)
            facts_coll = self._db.collection(f"{path}/facts")
            query = facts_coll.order_by(
                "createdAt", direction=firestore.Query.DESCENDING
            ).limit(limit)
            return [doc.to_dict() for doc in query.stream()]

        return await asyncio.to_thread(_read)

    # ------------------------------------------------------------------
    # Raw Message History (Paginated)
    # ------------------------------------------------------------------

    async def add_message(
        self,
        user_id: str,
        company_id: str,
        agent_id: str,
        role: str,
        content: str,
    ) -> None:
        """Store a raw chat message."""

        def _write():
            path = self._memory_path(user_id, company_id, agent_id)
            self._db.collection(f"{path}/messages").document(
                str(uuid.uuid4())
            ).set(
                {
                    "role": role,
                    "content": content,
                    "timestamp": firestore.SERVER_TIMESTAMP,
                }
            )

        await asyncio.to_thread(_write)

    async def get_messages(
        self,
        user_id: str,
        company_id: str,
        agent_id: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Get recent messages, most recent last."""

        def _read():
            path = self._memory_path(user_id, company_id, agent_id)
            msgs_coll = self._db.collection(f"{path}/messages")
            query = msgs_coll.order_by(
                "timestamp", direction=firestore.Query.DESCENDING
            ).limit(limit)
            docs = list(query.stream())
            docs.reverse()  # Return in chronological order
            return [doc.to_dict() for doc in docs]

        return await asyncio.to_thread(_read)
