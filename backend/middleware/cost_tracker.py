"""
Cost Tracker — Token usage tracking and budget enforcement.

Tracks token usage per user/company and enforces daily budget limits.
Budget data stored in Firestore using atomic increment (Issue #23).

Predicted Issues: #23 (write contention), #37 (batch limits)
"""

from __future__ import annotations

import asyncio
import logging
import os
import time
from datetime import datetime, timezone
from typing import Any, Optional

from google.cloud import firestore  # type: ignore[import-untyped]

import random
from config import PRICING, DEFAULT_CEO_MODEL

NUM_SHARDS = 10

class CostTracker:
    """Tracks token usage and enforces budget limits."""

    def __init__(self, db: firestore.Client) -> None:
        self._db = db
        self._default_budget = float(
            os.getenv("DAILY_BUDGET_USD", "25.00")
        )

    def _get_user_budget_sync(self, user_id: str) -> float:
        """Fetch the user's daily budget from Firestore.

        IMPORTANT: SYNCHRONOUS Firestore I/O — must ONLY be called from within
        an asyncio.to_thread() wrapper (inside _update or _read lambdas).
        Calling it directly on the async event loop will block the FastAPI server.
        """
        doc = self._db.collection("users").document(user_id).collection("profile").document("settings").get()
        if doc.exists:
            data = doc.to_dict()
            if data and "dailyBudgetUsd" in data:
                return float(data["dailyBudgetUsd"])
        return self._default_budget

    async def track_usage(
        self,
        user_id: str,
        input_tokens: int,
        output_tokens: int,
        model: str = DEFAULT_CEO_MODEL,  # WARNING #1 FIX: canonical default
    ) -> dict[str, Any]:
        """Record token usage with model-aware pricing."""
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

        # Normalize model name (strip resource paths, gateway prefixes, and version tags)
        normalized_model = model.split("/")[-1].split("@")[0]
        
        # Fallback search: exact match -> normalized match -> gemini fallback
        tier = PRICING.get(model) or PRICING.get(normalized_model) or PRICING.get("gemini-1.5-pro", {"input": 1.25, "output": 5.00})

        
        estimated_cost = (
            (input_tokens / 1_000_000) * tier.get("input", 1.25)
            + (output_tokens / 1_000_000) * tier.get("output", 5.00)
        )

        def _update():
            user_budget = self._get_user_budget_sync(user_id)
            # Distributed counter: pick a random shard. Issue #23.
            shard_id = str(random.randint(0, NUM_SHARDS - 1))
            shard_ref = self._db.collection("usage").document(
                f"{user_id}_{today}"
            ).collection("shards").document(shard_id)
            
            shard_ref.set(
                {
                    "userId": user_id,
                    "date": today,
                    "inputTokens": firestore.Increment(input_tokens),
                    "outputTokens": firestore.Increment(output_tokens),
                    "estimatedCostUsd": firestore.Increment(estimated_cost),
                    "requestCount": firestore.Increment(1),
                    "lastModel": model,
                    "updatedAt": firestore.SERVER_TIMESTAMP,
                },
                merge=True,
            )

            # Sum up all shards manually (avoids missing Sum API in older SDKs)
            coll_ref = self._db.collection("usage").document(f"{user_id}_{today}").collection("shards")
            shards = list(coll_ref.stream())
            
            total_input = sum(doc.get("inputTokens") or 0 for doc in shards)
            total_output = sum(doc.get("outputTokens") or 0 for doc in shards)
            total_cost = sum(doc.get("estimatedCostUsd") or 0.0 for doc in shards)

            return {
                "inputTokens": total_input,
                "outputTokens": total_output,
                "estimatedCostUsd": total_cost,
                "_user_budget": user_budget
            }

        result = await asyncio.to_thread(_update)

        return {
            "date": today,
            "inputTokens": result.get("inputTokens", 0),
            "outputTokens": result.get("outputTokens", 0),
            "estimatedCostUsd": result.get("estimatedCostUsd", 0.0),
            "dailyBudgetUsd": result.get("_user_budget", self._default_budget),
            "budgetRemaining": max(
                0, result.get("_user_budget", self._default_budget) - result.get("estimatedCostUsd", 0.0)
            ),
        }

    async def check_budget(self, user_id: str) -> dict[str, Any]:
        """
        Phase 12: Adaptive Rate Limiting (Dynamic budget-aware quotas).
        Checks daily budget and applies dynamic throttling if the user is approaching their limit.
        Returns a dict: {"allowed": bool, "reason": str, "retry_after": int}
        """
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        now = time.time()

        def _read():
            user_budget = self._get_user_budget_sync(user_id)
            coll_ref = self._db.collection("usage").document(f"{user_id}_{today}").collection("shards")
            shards = list(coll_ref.stream())
            current_spend = sum(doc.get("estimatedCostUsd") or 0.0 for doc in shards)
            
            # Read last request time from a dedicated rate_limit doc
            rl_doc = self._db.collection("usage").document(f"{user_id}_rate_limit").get()
            last_request_time = 0.0
            if rl_doc.exists:
                last_request_time = rl_doc.to_dict().get("last_request", 0.0)
                
            return current_spend, user_budget, last_request_time

        def _update_last_request():
            self._db.collection("usage").document(f"{user_id}_rate_limit").set(
                {"last_request": now}, merge=True
            )

        current_spend, user_budget, last_request_time = await asyncio.to_thread(_read)
        consumption_pct = current_spend / user_budget if user_budget > 0 else 1.0

        if current_spend >= user_budget:
            logger.warning("Budget exceeded for user %s: $%.2f / $%.2f", user_id, current_spend, user_budget)
            return {"allowed": False, "reason": "Daily budget exceeded. Please try again tomorrow.", "retry_after": 86400}

        # Adaptive Rate Limiting
        required_cooldown = 0
        if consumption_pct > 0.95:
            required_cooldown = 60  # 1 request per minute at 95% capacity
        elif consumption_pct > 0.85:
            required_cooldown = 10  # 10s cooldown at 85% capacity

        time_since_last = now - last_request_time
        if required_cooldown > 0 and time_since_last < required_cooldown:
            wait_time = int(required_cooldown - time_since_last)
            logger.warning(f"Throttling user {user_id} (Budget {consumption_pct*100:.1f}% used). Wait {wait_time}s.")
            return {
                "allowed": False, 
                "reason": f"Approaching daily budget limit. Adaptive rate limiting active. Please wait {wait_time} seconds.",
                "retry_after": wait_time
            }

        # Update last request timestamp for future checks
        if required_cooldown > 0:
            await asyncio.to_thread(_update_last_request)

        return {"allowed": True, "reason": "ok", "retry_after": 0}

    async def record_voice_session(
        self,
        user_id: str,
        duration_sec: float,
        turn_count: int,
        estimated_cost: float,
    ) -> None:
        """Record a voice session's duration and cost. Issue #voice-cost."""
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

        def _update():
            shard_id = str(random.randint(0, NUM_SHARDS - 1))
            shard_ref = self._db.collection("usage").document(
                f"{user_id}_{today}"
            ).collection("shards").document(shard_id)
            
            shard_ref.set(
                {
                    "userId": user_id,
                    "date": today,
                    "voiceSessionCount": firestore.Increment(1),
                    "voiceDurationSec": firestore.Increment(round(duration_sec, 1)),
                    "voiceTurns": firestore.Increment(turn_count),
                    "estimatedCostUsd": firestore.Increment(estimated_cost),
                    "updatedAt": firestore.SERVER_TIMESTAMP,
                },
                merge=True,
            )

        await asyncio.to_thread(_update)

    async def get_usage(self, user_id: str) -> dict[str, Any]:
        """Get the current usage stats for today."""
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

        def _read():
            user_budget = self._get_user_budget_sync(user_id)
            coll_ref = self._db.collection("usage").document(f"{user_id}_{today}").collection("shards")
            shards = list(coll_ref.stream())
            
            return {
                "inputTokens": sum(doc.get("inputTokens") or 0 for doc in shards),
                "outputTokens": sum(doc.get("outputTokens") or 0 for doc in shards),
                "estimatedCostUsd": sum(doc.get("estimatedCostUsd") or 0.0 for doc in shards),
                "requestCount": sum(doc.get("requestCount") or 0 for doc in shards),
                "_user_budget": user_budget
            }

        result = await asyncio.to_thread(_read)

        return {
            "date": today,
            "inputTokens": result.get("inputTokens", 0),
            "outputTokens": result.get("outputTokens", 0),
            "estimatedCostUsd": result.get("estimatedCostUsd", 0.0),
            "requestCount": result.get("requestCount", 0),
            "dailyBudgetUsd": result.get("_user_budget", self._default_budget),
            "budgetRemaining": max(
                0, result.get("_user_budget", self._default_budget) - result.get("estimatedCostUsd", 0.0)
            ),
        }
