"""
Retry Guard — Model error handling with exponential backoff.

GROUND ZERO COMPLIANCE:
  - LlmAgent callbacks use EXACT type aliases. Issue #63.
  - before_model_callback:
      Callable[[CallbackContext, LlmRequest], Optional[LlmResponse]]
  - after_model_callback:
      Callable[[CallbackContext, LlmResponse], Optional[LlmResponse]]
  - For error handling, we use after_model_callback to detect errors in
    the response, since on_model_error_callback is an internal Runner hook.
  - Alternatively: wrap in a BasePlugin for App-level use.

References:
  - https://adk.dev/agents/llm-agents/#callbacks
  - https://adk.dev/plugins/
  - Predicted Issues: #122, #33, #63
"""

from __future__ import annotations

import asyncio
import contextvars
import logging
import random
from typing import Any, Optional

try:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models import LlmRequest, LlmResponse
except ImportError:
    # Fallback for ADK versions with different module paths
    try:
        from google.adk.agents import CallbackContext  # type: ignore
        from google.adk.models import LlmRequest, LlmResponse  # type: ignore
    except ImportError:
        # Ultimate fallback — use Any types
        from typing import Any as CallbackContext  # type: ignore
        from typing import Any as LlmRequest  # type: ignore
        from typing import Any as LlmResponse  # type: ignore

logger = logging.getLogger(__name__)

# Retry configuration
_MAX_RETRIES = 3
_BASE_DELAY = 1.0  # seconds
_MAX_DELAY = 30.0  # seconds

# BUG 2 FIX: The old _retry_state was a module-level mutable dict — a Zero Global State
# violation. Under concurrent uvicorn requests, two coroutines could race to read/write
# the same key, producing incorrect retry counts and potential data corruption.
#
# Fix: Use a ContextVar so each asyncio Task gets its own isolated mapping.
# A ContextVar is copied per-task (via asyncio.create_task) and never shared
# between concurrent requests. No locks needed — it's inherently thread/task-safe.
#
# The value is a dict[invocation_id, retry_count] scoped to the current request task.
_retry_state_var: contextvars.ContextVar[dict[str, int]] = contextvars.ContextVar(
    "_retry_state", default=None  # type: ignore[assignment]
)


def _get_retry_state() -> dict[str, int]:
    """Get the per-task retry state dict, lazily initializing if needed."""
    state = _retry_state_var.get(None)
    if state is None:
        state = {}
        _retry_state_var.set(state)
    return state



def _should_retry(error_text: str) -> bool:
    """Check if the error is retryable."""
    lower = error_text.lower()
    retryable = [
        "429", "rate limit", "quota", "resource exhausted",
        "500", "503", "timeout", "deadline exceeded",
        "service unavailable", "internal error",
    ]
    return any(pattern in lower for pattern in retryable)


def _is_safety_block(error_text: str) -> bool:
    """Check if the error is a safety filter block."""
    lower = error_text.lower()
    return any(
        pattern in lower
        for pattern in ["safety", "blocked", "harm_category"]
    )


async def after_model_callback(
    callback_context: CallbackContext,
    llm_response: LlmResponse,
) -> Optional[LlmResponse]:
    """
    Inspect model responses for error indicators.

    EXACT SIGNATURE (Issue #63):
        AfterModelCallback = Callable[
            [CallbackContext, LlmResponse], Optional[LlmResponse]
        ]

    Returns:
        None → proceed with the original LlmResponse
        LlmResponse → return modified response
    """
    # Check if the response contains any error parts or empty content
    if llm_response and llm_response.content:
        for part in llm_response.content.parts or []:
            text = getattr(part, "text", "") or ""
            if _is_safety_block(text):
                logger.warning(
                    "Safety filter detected in response: %s",
                    text[:200],
                )
                # Don't retry safety blocks — they'll fail again. Issue #33.
                return None

    return None  # Proceed with original response


async def retry_on_error(
    error: Exception,
    invocation_id: str = "default",
) -> bool:
    """
    Standalone retry helper for use in _run_agent_background().

    This is NOT an ADK callback — it's called by our own error handling
    in main.py's background task runner.

    Returns:
        True to retry, False to give up.
    """
    error_str = str(error)
    _retry_state = _get_retry_state()
    retry_count = _retry_state.get(invocation_id, 0)

    if _is_safety_block(error_str):
        logger.warning("Safety block — not retrying: %s", error_str[:200])
        _retry_state.pop(invocation_id, None)
        return False

    if _should_retry(error_str) and retry_count < _MAX_RETRIES:
        delay = min(
            _BASE_DELAY * (2 ** retry_count) + random.uniform(0, 1),
            _MAX_DELAY,
        )
        logger.warning(
            "Retryable error. Waiting %.1fs (attempt %d/%d): %s",
            delay, retry_count + 1, _MAX_RETRIES, error_str[:100],
        )
        _retry_state[invocation_id] = retry_count + 1
        await asyncio.sleep(delay)
        return True

    # Exhausted or non-retryable
    logger.error("Not retrying (attempt %d): %s", retry_count, error_str[:500])
    _retry_state.pop(invocation_id, None)
    # No LRU eviction needed — ContextVar dict is per-task and garbage-collected
    # automatically when the task completes. No global accumulation possible.
    return False

