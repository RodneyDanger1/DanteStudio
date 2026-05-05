"""
Firebase Authentication middleware for FastAPI.

GROUND ZERO COMPLIANCE:
  - verify_id_token is SYNCHRONOUS (I/O blocking). Issue #53, #108.
  - MUST wrap in asyncio.to_thread() to prevent event-loop blocking.
  - Tokens expire after 1 hour; frontend handles refresh via onIdTokenChanged.
  - LOCAL_DEV mode: When ENVIRONMENT=development AND token is "demo-token",
    return a mock user instead of calling Firebase. AUDIT FIX #5.

References:
  - https://firebase.google.com/docs/auth/admin/verify-id-tokens
  - Predicted Issues: #29, #53, #79, #81, #108
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

import firebase_admin
from firebase_admin import auth, credentials

logger = logging.getLogger(__name__)

# ------------------------------------------------------------------
# Environment
# ------------------------------------------------------------------

_IS_LOCAL_DEV = os.getenv("ENVIRONMENT") == "development"
_DEMO_TOKEN = "demo-token"

_DEMO_USER: dict[str, Any] = {
    "uid": "demo-user-local-dev",
    "email": "demo@localhost",
    "name": "Demo Developer",
    "picture": "",
}

# ------------------------------------------------------------------
# Firebase Admin SDK initialization (happens once at import time)
# ------------------------------------------------------------------

_firebase_app: firebase_admin.App | None = None


def _init_firebase() -> firebase_admin.App | None:
    """Initialize Firebase Admin SDK. Idempotent."""
    global _firebase_app
    if _firebase_app is not None:
        return _firebase_app

    # In LOCAL_DEV mode, Firebase init is optional
    try:
        cred_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
        if cred_path and os.path.exists(cred_path):
            cred = credentials.Certificate(cred_path)
        else:
            # Use Application Default Credentials (Cloud Run)
            cred = credentials.ApplicationDefault()

        _firebase_app = firebase_admin.initialize_app(cred)
        logger.info("Firebase Admin SDK initialized")
    except Exception as e:
        if _IS_LOCAL_DEV:
            logger.warning(
                "Firebase Admin SDK init failed in LOCAL_DEV mode — "
                "demo-token auth will still work. Error: %s", e
            )
        else:
            raise

    return _firebase_app


# Initialize on module load
_init_firebase()

# ------------------------------------------------------------------
# Bug #9 Fix: Module-level Firestore singleton for allowlist checks.
# ------------------------------------------------------------------
_allowlist_db_async: Any | None = None

def _get_allowlist_db_async() -> Any:
    """Lazy singleton for the Firestore AsyncClient used in allowlist checks."""
    global _allowlist_db_async
    if _allowlist_db_async is None:
        from google.cloud.firestore import AsyncClient
        _allowlist_db_async = AsyncClient()
    return _allowlist_db_async


# ------------------------------------------------------------------
# Token verification
# ------------------------------------------------------------------


async def verify_firebase_token(token: str) -> dict[str, Any]:
    """
    Verify a Firebase ID token and return the decoded claims.

    CRITICAL: auth.verify_id_token() is COMPLETELY SYNCHRONOUS.
    Calling it directly in an async route blocks the ENTIRE event loop
    for 100-500ms per call. Issue #108.

    AUDIT FIX #5: In LOCAL_DEV mode, "demo-token" returns a mock user
    without calling Firebase. This allows development without credentials.
    """
    if not token:
        raise ValueError("Authentication token is required")

    # Strip "Bearer " prefix if present
    if token.startswith("Bearer "):
        token = token[7:]

    # --- SECURITY HARDENING (Bug 14.2) ---
    # Removed LOCAL_DEV demo-token bypass to prevent accidental production leaks.
    # All developers must now use real Firebase tokens even in local development.

    # MANDATORY: Run in thread to prevent event-loop blocking. Issue #53.
    # Note: firebase_admin doesn't have a native async verify_id_token yet.
    decoded = await asyncio.to_thread(auth.verify_id_token, token)

    email = decoded.get("email", "")
    
    # AUDIT FIX: Strict Backend Email Allowlist via Firestore
    if not _IS_LOCAL_DEV:
        is_allowed = False
        try:
            # Bug #9 Fix: use the module-level async singleton.
            db = _get_allowlist_db_async()
            doc_ref = db.collection("allowlist").document(email)
            doc = await doc_ref.get()
            if doc.exists:
                is_allowed = True
        except Exception as e:
            logger.error("Error checking Firestore allowlist: %s", e)
            
        if not is_allowed:
            logger.warning("Unauthorized email attempted access: %s", email)
            # Raise ValueError — NOT HTTPException — so this works in both
            # REST routes (where _authenticate wraps it in HTTPException 403)
            # and WebSocket handlers (where HTTPException is not caught by middleware).
            raise ValueError("Unauthorized user. Email not on allowlist.")

    return {
        "uid": decoded["uid"],
        "email": email,
        "name": decoded.get("name", ""),
        "picture": decoded.get("picture", ""),
    }


async def get_current_user(authorization: str | None) -> dict[str, Any]:
    """
    Extract and verify the current user from the Authorization header.

    Usage in FastAPI:
        @app.get("/api/protected")
        async def protected_route(
            authorization: str | None = Header(None),
        ):
            user = await get_current_user(authorization)
    """
    if not authorization:
        # --- SECURITY HARDENING (Bug 14.2) ---
        # Removed LOCAL_DEV missing auth header fallback.
        raise ValueError("Missing Authorization header")

    return await verify_firebase_token(authorization)
