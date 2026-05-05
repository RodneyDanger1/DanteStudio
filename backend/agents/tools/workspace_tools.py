"""
Google Workspace Tools for Dante.
Allows agents to read Gmail and Search Drive.

IMPORTANT: Both search_emails and search_drive are SYNCHRONOUS functions.
They are safe to use as ADK tools because _async_tool_wrap() in orchestrator.py
wraps them in asyncio.to_thread(). Do NOT convert these to async def — the
googleapiclient.discovery.build() and service.users() calls are blocking and
will deadlock if awaited directly on the event loop.

Item 4 Fix — OAuth Token Refresh:
  The frontend now sends X-Workspace-Token as a JSON blob:
    {"access_token": "ya29...", "refresh_token": "1//...", "client_id": "...", "client_secret": "..."}
  
  The orchestrator stores this as `user:workspace_token` in session state.
  _get_creds() parses the blob and builds a Credentials object with full
  refresh capability using token_uri='https://oauth2.googleapis.com/token'.
  google-auth will automatically refresh the access_token before it expires.

  Legacy fallback: if workspace_token is a plain string (old format), still
  works — just without refresh capability for the first hour.
"""

from __future__ import annotations

import json
import logging
import os

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build

logger = logging.getLogger(__name__)

# These env vars are set via Cloud Run secrets for server-side refresh.
# Only needed if you want the backend to be able to refresh tokens independently
# of the frontend re-authenticating. Optional — refresh still works if client_id
# and client_secret come from the frontend JSON blob.
_SERVER_CLIENT_ID = os.getenv("GOOGLE_OAUTH_CLIENT_ID")
_SERVER_CLIENT_SECRET = os.getenv("GOOGLE_OAUTH_CLIENT_SECRET")
_TOKEN_URI = "https://oauth2.googleapis.com/token"


def _get_creds(tool_context) -> Credentials:
    """Extract and build OAuth2 Credentials from tool_context.

    Accepts two formats for the workspace_token:
    1. JSON blob (preferred — supports refresh):
       {"access_token": "...", "refresh_token": "...", "client_id": "...", "client_secret": "..."}
    2. Plain string (legacy — access_token only, no refresh):
       "ya29.a0AS..."

    Item 4 Fix: Credentials are now built with refresh_token + token_uri so
    google-auth auto-refreshes silently before the ~1-hour expiry.
    """
    raw_token: str | None = None

    if tool_context:
        # ADK 2.0: token injected into session state by orchestrator
        state = getattr(tool_context, "state", {})
        if isinstance(state, dict):
            raw_token = state.get("user:workspace_token")

        # Legacy: try metadata dict
        if not raw_token and hasattr(tool_context, "metadata") and tool_context.metadata:
            raw_token = tool_context.metadata.get("workspace_token")

    # Final fallback for local dev / testing
    if not raw_token:
        raw_token = os.getenv("GOOGLE_WORKSPACE_TOKEN")

    if not raw_token:
        raise Exception(
            "Authentication required for Workspace tools. "
            "Please ensure you are logged in and have granted "
            "Google Drive/Gmail permissions. "
            "workspace_token was not found in session state or environment."
        )

    # ── Parse the token ──────────────────────────────────────────────────────
    # Try JSON blob first (Item 4 Fix)
    token_data: dict | None = None
    if raw_token.strip().startswith("{"):
        try:
            token_data = json.loads(raw_token)
        except json.JSONDecodeError as e:
            logger.warning("workspace_token looks like JSON but failed to parse: %s", e)

    if token_data:
        access_token = token_data.get("access_token")
        refresh_token = token_data.get("refresh_token")
        # Use client credentials from the blob; fall back to server env vars
        client_id = token_data.get("client_id") or _SERVER_CLIENT_ID
        client_secret = token_data.get("client_secret") or _SERVER_CLIENT_SECRET

        if not access_token:
            raise Exception("workspace_token JSON blob is missing 'access_token'.")

        if refresh_token and client_id and client_secret:
            # Full refresh-capable credentials — Item 4 Fix
            logger.debug("Building refreshable Credentials from JSON blob.")
            return Credentials(
                token=access_token,
                refresh_token=refresh_token,
                token_uri=_TOKEN_URI,
                client_id=client_id,
                client_secret=client_secret,
            )
        else:
            # Partial blob — access_token only, log what's missing
            missing = [
                k for k, v in {
                    "refresh_token": refresh_token,
                    "client_id": client_id,
                    "client_secret": client_secret,
                }.items() if not v
            ]
            logger.warning(
                "workspace_token JSON is missing %s — token cannot be refreshed. "
                "Tools will fail after ~1 hour. See workspace_tools.py Item 4 Fix.",
                missing,
            )
            return Credentials(access_token)

    else:
        # Legacy: plain access_token string
        logger.debug(
            "workspace_token is a plain string — no refresh capability. "
            "Tools will stop working after ~1 hour. "
            "Update frontend to send JSON blob (see workspace_tools.py Item 4 Fix)."
        )
        return Credentials(raw_token)


def search_emails(query: str, tool_context=None) -> str:
    """Search the user's Gmail for a specific query. Returns snippets of matching emails."""
    try:
        creds = _get_creds(tool_context)
        service = build("gmail", "v1", credentials=creds)

        results = (
            service.users()
            .messages()
            .list(userId="me", q=query, maxResults=5)
            .execute()
        )
        messages = results.get("messages", [])

        if not messages:
            return "No emails found matching that query."

        output = []
        for msg in messages:
            m = service.users().messages().get(userId="me", id=msg["id"]).execute()
            snippet = m.get("snippet", "")
            output.append(f"- {snippet}")

        return "\n".join(output)
    except Exception as e:
        logger.error("search_emails failed: %s", e)
        return f"Failed to search emails: {str(e)}"


def search_drive(query: str, tool_context=None) -> str:
    """Search the user's Google Drive for files. Returns file names and IDs."""
    try:
        creds = _get_creds(tool_context)
        service = build("drive", "v3", credentials=creds)

        # AUDIT FIX: Escape single quotes to prevent Drive API query injection.
        safe_query = query.replace("'", "\\'")
        results = (
            service.files()
            .list(
                q=f"name contains '{safe_query}'",
                pageSize=5,
                fields="files(id, name)",
            )
            .execute()
        )
        items = results.get("files", [])

        if not items:
            return f"No files found matching '{query}'."

        return "\n".join(
            f"- {item['name']} (ID: {item['id']})" for item in items
        )
    except Exception as e:
        logger.error("search_drive failed: %s", e)
        return f"Error: Failed to search drive: {str(e)}"


# ADK-compatible aliases used in GLOBAL_TOOL_MAP
search_gmail = search_emails
search_google_drive = search_drive
