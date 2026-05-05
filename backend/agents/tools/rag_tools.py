"""
RAG Search Tools — Vector search and semantic retrieval for Company Brain.

Fixes applied (2026-05-04 audit):
  - Rule 4: All blocking I/O (embed_content, Firestore .get()/.stream())
    is now wrapped in asyncio.to_thread() — no event loop freezing.
  - Rule 5: search_company_brain_tool now uses Vertex AI text-embedding-005
    + cosine similarity for semantic paragraph matching instead of naive
    substring search.
  - Rule 2: Embedding model updated from 'text-embedding-004' to
    'text-embedding-005' (canonical 2026 GA endpoint).
  - Both functions are now `async def` so ADK can await them directly.
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import json
import time

import google.genai
from google.cloud import firestore
from google.cloud.firestore import AsyncClient
from google.cloud.firestore_v1.vector import Vector
from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
from config import map_model_name

logger = logging.getLogger(__name__)

# Lazy Singletons — prevent connection exhaustion on Cloud Run cold starts
_db_async: AsyncClient | None = None
_genai_client: google.genai.Client | None = None

def _get_db_async() -> AsyncClient:
    global _db_async
    if _db_async is None:
        _db_async = AsyncClient()
    return _db_async

def _get_genai_client() -> google.genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = google.genai.Client(
            vertexai=True,
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"),
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
        )
    return _genai_client

def _cosine_sim(v1: list[float], v2: list[float]) -> float:
    """Compute cosine similarity between two vectors."""
    dot = sum(a * b for a, b in zip(v1, v2))
    mag1 = math.sqrt(sum(a * a for a in v1))
    mag2 = math.sqrt(sum(a * a for a in v2))
    if mag1 == 0 or mag2 == 0:
        return 0
    return dot / (mag1 * mag2)

async def ingest_company_foundation(user_id: str, company_id: str, text: str) -> bool:
    """
    Chunk and embed foundational knowledge (e.g. business plan) into the company brain.
    This ensures agents can search it efficiently via search_company_brain.
    """
    if not text or len(text.strip()) < 10:
        return False

    try:
        client = _get_genai_client()
        db = _get_db_async()
        
        # 1. Chunking logic (2026 Materiality Standards)
        paragraphs = [p.strip() for p in text.split("\n\n") if len(p.strip()) > 50]
        if not paragraphs:
            paragraphs = [text] # Fallback if no double newlines

        # 2. Embed chunks
        embed_resp = await client.aio.models.embed_content(
            model=map_model_name("text-embedding-005"),
            contents=paragraphs
        )
        
        # 3. Store in the 'ceo' memory facts collection (The Company Brain)
        # Using the same path search_company_memory uses for consistency.
        facts_coll = db.collection(f"users/{user_id}/companies/{company_id}/agents/ceo/memory/facts")
        
        batch = db.batch()
        for i, para in enumerate(paragraphs):
            doc_id = f"foundation_{i}" # Stable IDs for foundation chunks
            batch.set(facts_coll.document(doc_id), {
                "text": para,
                "embedding": Vector(embed_resp.embeddings[i].values),
                "category": "foundation",
                "source_date": time.strftime("%Y-%m-%d"),
                "createdAt": firestore.SERVER_TIMESTAMP,
            })
            
        await batch.commit()
        logger.info("Successfully ingested foundational knowledge for company %s", company_id)
        return True
        
    except Exception as e:
        logger.error("Foundation ingestion failed: %s", e)
        return False

async def search_company_brain_tool(query: str, tool_context=None) -> str:
    """Search the company's core business plan and strategy using the vectorized foundation index."""
    try:
        state = getattr(tool_context, "state", {})
        company_id = state.get("app:company_id")
        user_id = state.get("user:uid")

        if not company_id or not user_id:
            return "Error: Context missing."

        client = _get_genai_client()
        embed_resp = await client.aio.models.embed_content(
            model=map_model_name("text-embedding-005"),
            contents=query
        )
        query_vector = embed_resp.embeddings[0].values

        db = _get_db_async()
        # Search the foundation chunks stored in the CEO's memory
        facts_ref = db.collection(f"users/{user_id}/companies/{company_id}/agents/ceo/memory/facts")

        docs = []
        async for doc in facts_ref.where("category", "==", "foundation").find_nearest(
            vector_field="embedding",
            query_vector=Vector(query_vector),
            distance_measure=DistanceMeasure.COSINE,
            limit=3,
        ).stream():
            docs.append(doc)

        if not docs:
            # Fallback: Check if we have the raw plan to return at least something
            doc_ref = db.collection("users").document(user_id).collection("companies").document(company_id)
            comp_doc = await doc_ref.get()
            if comp_doc.exists:
                plan = (comp_doc.to_dict() or {}).get("business_plan", "")
                if plan: return f"Note: No indexed foundation found. Raw plan snippet: {plan[:500]}"
            return "No relevant foundation facts found."

        return "\n\n".join([d.to_dict().get("text", "") for d in docs])

    except Exception as e:
        logger.error("Brain search failed: %s", e)
        return f"Brain search error: {str(e)}"

async def search_company_memory_tool(query: str, tool_context=None) -> str:
    """Search historical facts and lessons learned using Firestore native vector search."""
    try:
        state = getattr(tool_context, "state", {})
        company_id = state.get("app:company_id")
        user_id = state.get("user:uid")

        if not company_id or not user_id: 
            return "Error: Context missing."

        client = _get_genai_client()
        embed_resp = await client.aio.models.embed_content(
            model=map_model_name("text-embedding-005"),
            contents=query
        )
        query_vector = embed_resp.embeddings[0].values

        db = _get_db_async()
        facts_ref = db.collection(f"users/{user_id}/companies/{company_id}/agents/ceo/memory/facts")

        # NATIVE ASYNC VECTOR SEARCH (No to_thread needed)
        docs = []
        async for doc in facts_ref.find_nearest(
            vector_field="embedding",
            query_vector=Vector(query_vector),
            distance_measure=DistanceMeasure.COSINE,
            limit=5,
        ).stream():
            docs.append(doc)

        if not docs:
            return "No relevant historical facts found."

        result_texts = []
        for d in docs:
            data = d.to_dict()
            if data and "text" in data:
                result_texts.append(f"- {data['text']}")

        return "\n".join(result_texts)

    except Exception as e:
        logger.error("Memory search failed: %s", e)
        return f"Memory search error: {str(e)}"

# ADK 2.0 exports — maintain backwards compatibility with any existing imports
search_company_brain = search_company_brain_tool
search_company_memory = search_company_memory_tool
