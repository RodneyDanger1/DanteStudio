"""
Search ADK Docs tool — Vector similarity search over indexed documentation.

Bugs fixed (2026-05-04 audit pass #3):
  - BUG 1 (CRITICAL): module-level `_db = firestore.Client()` executed at
    import time on every Cloud Run cold start, before ADC credentials are
    available. Moved to lazy singleton via _get_db().
  - BUG 2 (HIGH): model='text-embedding-004' — stale, deprecated 2025 model.
    Updated to canonical 2026 GA endpoint 'text-embedding-005'.
  - BUG 3 (HIGH): `collection_ref.find_nearest(...).stream()` is a BLOCKING
    synchronous call. Running it on the async event loop without
    asyncio.to_thread() stalls the entire server for the duration of the
    Firestore RPC (typically 50-300ms). Fixed with to_thread wrapper.
  - Unused import `from google.adk.tools import FunctionTool` removed.
"""

from __future__ import annotations

import asyncio
import logging
import os

import google.genai
from google.cloud import firestore
from google.cloud.firestore_v1.vector import Vector
from google.cloud.firestore_v1.base_vector_query import DistanceMeasure

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# BUG 1 FIX: Lazy singleton — NOT module-level eager instantiation.
#
# `firestore.Client()` at import time causes two problems on Cloud Run:
#   1. ADC credentials may not be fully initialised on first cold start.
#   2. It counts against the 10-second import timeout for the first request.
# ---------------------------------------------------------------------------
_db: "firestore.Client | None" = None


def _get_db() -> "firestore.Client":
    global _db
    if _db is None:
        _db = firestore.Client()
    return _db


async def search_adk_docs_tool(query: str) -> str:
    """Search the official ADK 2.0 documentation for answers about building agents, tools, memory, or sessions. Use this BEFORE answering any ADK-related questions."""
    try:
        # ── Step 1: Embed the query with the canonical 2026 model ────────────
        client = google.genai.Client(
            vertexai=True,
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv(
                "VITE_FIREBASE_PROJECT_ID", "personal-agency-official"
            ),
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
        )

        # Rule 4 fix: wrap blocking embed_content call
        response = await asyncio.to_thread(
            client.models.embed_content,
            # BUG 2 FIX: canonical 2026 GA embedding endpoint
            model="text-embedding-005",
            contents=query,
        )
        query_vector = response.embeddings[0].values

        # ── Step 2: Firestore native vector search (BUG 3 FIX) ──────────────
        # `find_nearest().stream()` is a synchronous blocking iterator.
        # Without to_thread it blocks the entire uvicorn event loop.
        def _run_vector_query() -> list[dict]:
            collection_ref = _get_db().collection("platform_knowledge")
            docs = collection_ref.find_nearest(
                vector_field="embedding",
                query_vector=Vector(query_vector),
                distance_measure=DistanceMeasure.COSINE,
                limit=3,
            ).stream()
            return [doc.to_dict() for doc in docs]

        # BUG 3 FIX: wrapped in asyncio.to_thread
        raw_docs = await asyncio.to_thread(_run_vector_query)

        # ── Step 3: Format results ────────────────────────────────────────────
        results = [
            (d["content"], d.get("url", "unknown"))
            for d in raw_docs
            if "content" in d
        ]

        if not results:
            return (
                "No relevant ADK documentation found in the knowledge base. "
                "Try rephrasing your question or check https://google.github.io/adk-docs/"
            )

        formatted = "\n".join(
            f"--- Document {i+1} (Source: {url}) ---\n{content}\n"
            for i, (content, url) in enumerate(results)
        )
        return formatted

    except Exception as e:
        logger.error("search_adk_docs_tool failed: %s", e, exc_info=True)
        return (
            f"Failed to search ADK documentation: {str(e)}. "
            "As a fallback, refer to https://google.github.io/adk-docs/"
        )


# ADK-compatible alias — name used in GLOBAL_TOOL_MAP
search_adk_docs = search_adk_docs_tool
