"""
Custom Firestore Session Service for ADK 2.0.

GROUND ZERO COMPLIANCE:
  - Extends BaseSessionService (NOT InMemorySessionService).
  - append_event() calls await super().append_event(session, event) FIRST
    to ensure temp state handling (_apply_temp_state, _trim_temp_delta_state).
  - State scoping: app: → app-level doc, user: → user-level doc,
    no prefix → session doc. temp: keys are trimmed by super().
  - Events stored in subcollections: sessions/{id}/events/{eventId}
    to avoid Firestore 1MB document limit.
  - Session.state is dict[str, Any], NOT the internal State class.
  - Uses model_dump(by_alias=True) for camelCase serialization.
  - Session IDs validated to ^[a-zA-Z0-9_-]+$ to prevent
    Firestore path injection.
  - Optimistic concurrency via _storage_update_marker = doc.update_time.
  - All sync firebase-admin calls wrapped in asyncio.to_thread().
  - Batch writes chunked to ≤450 operations (below 500 limit).

References:
  - google.adk.sessions.base_session_service (source of truth)
  - google.adk.sessions._session_util (state delta extraction)
  - Predicted Issues: #51, #67, #68, #71, #87, #97, #98, #101, #102, #106, #130, #135, #136
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from typing import Any, Optional

try:
    from google.adk.events import Event
    from google.adk.sessions import Session
except ImportError:
    # Fallback types if ADK import paths differ
    Event = dict  # type: ignore
    Session = dict  # type: ignore

try:
    from google.adk.sessions.base_session_service import (
        BaseSessionService,
        GetSessionConfig,
        ListSessionsResponse,
    )
except ImportError:
    try:
        from google.adk.sessions import (
            BaseSessionService,
            GetSessionConfig,
            ListSessionsResponse,
        )
    except ImportError:
        # Ultimate fallback
        from abc import ABC as BaseSessionService  # type: ignore
        from pydantic import BaseModel as GetSessionConfig  # type: ignore
        from pydantic import BaseModel as ListSessionsResponse  # type: ignore
from google.cloud import firestore  # type: ignore[import-untyped]
from google.cloud.firestore_v1 import DocumentReference, DocumentSnapshot
from pydantic import BaseModel

class ListSessionsConfig(BaseModel):
    max_sessions: Optional[int] = None

logger = logging.getLogger(__name__)

# --------------------------------------------------------------------------
# Constants
# --------------------------------------------------------------------------

_SESSION_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_-]+$")
_MAX_BATCH_SIZE = 450  # Firestore hard limit is 500; we use 450 for margin
_STATE_PREFIX_APP = "app:"
_STATE_PREFIX_USER = "user:"
_STATE_PREFIX_TEMP = "temp:"


def _validate_session_id(session_id: str) -> None:
    """Validate session ID for Firestore path safety. Issue #98."""
    if not session_id or not _SESSION_ID_PATTERN.match(session_id):
        raise ValueError(
            f"Invalid session_id '{session_id}'. Must match ^[a-zA-Z0-9_-]+$"
        )


def _sanitize_state_for_firestore(state: dict[str, Any]) -> dict[str, Any]:
    """
    Ensure all state values are JSON-serializable primitives.
    Firestore SDK crashes with ValueError on tuples, Pydantic models, etc.
    Issue #135.
    """
    try:
        # Round-trip through JSON to force serialization
        serialized = json.dumps(state, default=_pydantic_encoder)
        return json.loads(serialized)
    except (TypeError, ValueError) as e:
        logger.warning("State sanitization required: %s", e)
        # Fallback: filter out non-serializable values
        clean: dict[str, Any] = {}
        for k, v in state.items():
            try:
                json.dumps(v, default=_pydantic_encoder)
                clean[k] = v
            except (TypeError, ValueError):
                logger.warning("Dropping non-serializable state key: %s", k)
        return clean


def _pydantic_encoder(obj: Any) -> Any:
    """JSON encoder that handles Pydantic models."""
    if isinstance(obj, BaseModel):
        return obj.model_dump()
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def _split_state_by_scope(
    state: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """
    Split state into (app_state, user_state, session_state).

    - app: prefix → persisted at app level
    - user: prefix → persisted at user level
    - temp: prefix → should already be trimmed by super(), but we guard anyway
    - no prefix → session-scoped

    Issue #68.
    """
    app_state: dict[str, Any] = {}
    user_state: dict[str, Any] = {}
    session_state: dict[str, Any] = {}

    for key, value in state.items():
        if key.startswith(_STATE_PREFIX_TEMP):
            # temp: keys should be trimmed by super().append_event().
            # Double-guard: never persist temp keys. Issue #67.
            continue
        elif key.startswith(_STATE_PREFIX_APP):
            app_state[key] = value
        elif key.startswith(_STATE_PREFIX_USER):
            user_state[key] = value
        else:
            session_state[key] = value

    return app_state, user_state, session_state


class FirestoreSessionService(BaseSessionService):
    """
    Production Firestore-backed session service for ADK 2.0.

    Storage layout:
        adk_sessions/{app_name}/sessions/{session_id}        → session doc
        adk_sessions/{app_name}/sessions/{session_id}/events/ → event subcollection
        adk_sessions/{app_name}/app_state                     → app-level state
        adk_sessions/{app_name}/user_state/{user_id}          → user-level state

    Thread safety:
        All Firestore operations are run via asyncio.to_thread() to prevent
        event-loop blocking. Issue #53.
    """

    def __init__(
        self,
        db: firestore.Client | None = None,
        collection_prefix: str = "adk_sessions",
    ) -> None:
        super().__init__()
        self._db = db or firestore.Client()
        self._prefix = collection_prefix

    # ------------------------------------------------------------------
    # Path helpers
    # ------------------------------------------------------------------

    def _sessions_collection(self, app_name: str) -> str:
        return f"{self._prefix}/{app_name}/sessions"

    def _session_doc_ref(self, app_name: str, session_id: str) -> DocumentReference:
        return self._db.collection(self._sessions_collection(app_name)).document(
            session_id
        )

    def _events_collection_ref(self, app_name: str, session_id: str):
        return self._session_doc_ref(app_name, session_id).collection("events")

    def _app_state_ref(self, app_name: str) -> DocumentReference:
        return self._db.collection(self._prefix).document(app_name).collection(
            "app_state"
        ).document("current")

    def _user_state_ref(self, app_name: str, user_id: str) -> DocumentReference:
        return self._db.collection(self._prefix).document(app_name).collection(
            "user_state"
        ).document(user_id)

    # ------------------------------------------------------------------
    # create_session
    # ------------------------------------------------------------------

    async def create_session(
        self,
        *,
        app_name: str,
        user_id: str,
        state: dict[str, Any] | None = None,
        session_id: str | None = None,
    ) -> Session:
        """Create a new session and persist to Firestore."""
        sid = session_id or str(uuid.uuid4())
        _validate_session_id(sid)

        initial_state = state or {}

        session = Session(
            app_name=app_name,
            user_id=user_id,
            id=sid,
            state=initial_state,
            events=[],
            last_update_time=time.time(),
        )

        # Split and persist state by scope
        app_state, user_state, session_state = _split_state_by_scope(initial_state)

        session_data = {
            "appName": app_name,
            "userId": user_id,
            "sessionId": sid,
            "state": _sanitize_state_for_firestore(session_state),
            "createdAt": firestore.SERVER_TIMESTAMP,
            "updatedAt": firestore.SERVER_TIMESTAMP,
            "lastUpdateTime": session.last_update_time,
        }

        def _write() -> None:
            doc_ref = self._session_doc_ref(app_name, sid)
            doc_ref.set(session_data)

            # Persist app-scoped state
            if app_state:
                self._app_state_ref(app_name).set(
                    _sanitize_state_for_firestore(app_state), merge=True
                )

            # Persist user-scoped state
            if user_state:
                self._user_state_ref(app_name, user_id).set(
                    _sanitize_state_for_firestore(user_state), merge=True
                )

        await asyncio.to_thread(_write)

        logger.info(
            "Created session %s for app=%s user=%s", sid, app_name, user_id
        )
        return session

    # ------------------------------------------------------------------
    # get_session
    # ------------------------------------------------------------------

    async def get_session(
        self,
        *,
        app_name: str,
        user_id: str,
        session_id: str,
        config: GetSessionConfig | None = None,
    ) -> Session | None:
        """Retrieve a session from Firestore, including events from subcollection."""
        _validate_session_id(session_id)

        def _read() -> tuple[DocumentSnapshot | None, list[dict]]:
            doc_ref = self._session_doc_ref(app_name, session_id)
            doc = doc_ref.get()
            if not doc.exists:
                return None, []

            # Load events from subcollection, ordered by timestamp
            events_ref = self._events_collection_ref(app_name, session_id)
            query = events_ref.order_by("timestamp")

            # Respect config for event limiting
            if config and config.num_recent_events is not None:
                # For recent events, we order descending, limit, then reverse
                query = events_ref.order_by(
                    "timestamp", direction=firestore.Query.DESCENDING
                ).limit(config.num_recent_events)
                event_docs = list(query.stream())
                event_docs.reverse()
            else:
                # Issue #160 Data Bomb Prevention:
                # If ADK doesn't ask for a limit, we enforce a strict memory safety ceiling.
                query = events_ref.order_by(
                    "timestamp", direction=firestore.Query.DESCENDING
                ).limit(150)
                event_docs = list(query.stream())
                event_docs.reverse()

            events_data = [edoc.to_dict() for edoc in event_docs]
            return doc, events_data

        doc_snapshot, events_data = await asyncio.to_thread(_read)

        if doc_snapshot is None or not doc_snapshot.exists:
            return None

        data = doc_snapshot.to_dict()
        if data is None:
            return None

        # Verify user ownership
        if data.get("userId") != user_id:
            logger.warning(
                "Session %s belongs to user %s, not %s",
                session_id, data.get("userId"), user_id,
            )
            return None

        # Reconstruct state: merge session + app + user scoped state
        session_state = data.get("state", {})

        # Load app-scoped state
        def _load_scoped_state() -> tuple[dict, dict]:
            app_doc = self._app_state_ref(app_name).get()
            app_s = app_doc.to_dict() if app_doc.exists else {}

            user_doc = self._user_state_ref(app_name, user_id).get()
            user_s = user_doc.to_dict() if user_doc.exists else {}

            return app_s or {}, user_s or {}

        app_s, user_s = await asyncio.to_thread(_load_scoped_state)

        # Merge all scopes into the session state
        merged_state: dict[str, Any] = {}
        merged_state.update(app_s)
        merged_state.update(user_s)
        merged_state.update(session_state)

        # Reconstruct Event objects from stored data
        events: list[Event] = []
        for edata in events_data:
            try:
                event_payload = edata.get("payload", edata)
                event = Event.model_validate(event_payload)
                events.append(event)
            except Exception as e:
                logger.warning("Failed to deserialize event: %s", e)
                continue

        session = Session(
            app_name=app_name,
            user_id=user_id,
            id=session_id,
            state=merged_state,
            events=events,
            last_update_time=data.get("lastUpdateTime", 0.0),
        )

        # Set the storage update marker for optimistic concurrency. Issue #87.
        session._storage_update_marker = doc_snapshot.update_time

        return session

    # ------------------------------------------------------------------
    # list_sessions
    # ------------------------------------------------------------------

    async def list_sessions(
        self,
        *,
        app_name: str,
        user_id: str,
        config: ListSessionsConfig | None = None,
    ) -> ListSessionsResponse:
        """List all sessions for a user in an app."""

        def _list() -> list[dict]:
            coll = self._db.collection(self._sessions_collection(app_name))
            query = coll.where("userId", "==", user_id).order_by(
                "updatedAt", direction=firestore.Query.DESCENDING
            )

            if config and config.max_sessions:
                query = query.limit(config.max_sessions)

            return [doc.to_dict() | {"_id": doc.id} for doc in query.stream()]

        docs = await asyncio.to_thread(_list)

        sessions: list[Session] = []
        for data in docs:
            sessions.append(
                Session(
                    app_name=app_name,
                    user_id=user_id,
                    id=data.get("sessionId", data.get("_id", "")),
                    state=data.get("state", {}),
                    events=[],  # Don't load events for list view
                    last_update_time=data.get("lastUpdateTime", 0.0),
                )
            )

        return ListSessionsResponse(sessions=sessions)

    # ------------------------------------------------------------------
    # delete_session
    # ------------------------------------------------------------------

    async def delete_session(
        self,
        *,
        app_name: str,
        user_id: str,
        session_id: str,
    ) -> None:
        """Delete a session and all its events. Issue #136: must delete subcollection first."""
        _validate_session_id(session_id)

        def _delete() -> None:
            # 1. Delete all events in the subcollection first (Issue #136)
            events_ref = self._events_collection_ref(app_name, session_id)
            self._batch_delete_collection(events_ref)

            # 2. Delete the session document itself
            self._session_doc_ref(app_name, session_id).delete()

        await asyncio.to_thread(_delete)
        logger.info("Deleted session %s for app=%s", session_id, app_name)

    def _batch_delete_collection(self, coll_ref) -> None:
        """Delete all documents in a collection using batched writes. Issue #99."""
        while True:
            time.sleep(0.01)  # Yield GIL for efficient thread concurrency
            docs = list(coll_ref.limit(_MAX_BATCH_SIZE).stream())
            if not docs:
                break

            batch = self._db.batch()
            for doc in docs:
                batch.delete(doc.reference)
            batch.commit()

    # ------------------------------------------------------------------
    # update_session
    # ------------------------------------------------------------------

    async def update_session(self, session: Session) -> None:
        """Update a session's state in Firestore."""
        state = dict(session.state) if session.state else {}
        app_state, user_state, session_state = _split_state_by_scope(state)

        def _update_state() -> None:
            # Update session document with session-scoped state only
            session_ref = self._session_doc_ref(session.app_name, session.id)
            session_ref.set(
                {
                    "state": _sanitize_state_for_firestore(session_state),
                    "updatedAt": firestore.SERVER_TIMESTAMP,
                    "lastUpdateTime": time.time(),
                },
                merge=True
            )

            # Persist app-scoped state changes
            if app_state:
                self._app_state_ref(session.app_name).set(
                    _sanitize_state_for_firestore(app_state), merge=True
                )

            # Persist user-scoped state changes
            if user_state:
                self._user_state_ref(session.app_name, session.user_id).set(
                    _sanitize_state_for_firestore(user_state), merge=True
                )

        await asyncio.to_thread(_update_state)

    # ------------------------------------------------------------------
    # append_event — THE MOST CRITICAL METHOD
    # ------------------------------------------------------------------

    async def append_event(self, session: Session, event: Event) -> Event:
        """
        Persist an event to Firestore using an atomic batch write.

        Pillar 10: Performance Optimization (Issue #51).
        Previously performed 2-4 serial writes per event. Now uses a single
        Firestore batch to commit the event document and all state updates
        (session, app, user) in one atomic round-trip.
        """
        # STEP 1: Process temp state via ADK base class
        processed_event = await super().append_event(session, event)

        # STEP 2: Prepare event payload
        event_data = processed_event.model_dump(
            by_alias=True, exclude_none=True, mode="json"
        )
        
        # B-2 FIX: Surface isDone/isError flags from state_delta directly in the
        # payload so the frontend ChatStream onSnapshot listener can trigger 
        # UI state resets (clearing spinners) immediately.
        if event.actions and event.actions.state_delta:
            delta = event.actions.state_delta
            if delta.get("temp:isDone") or delta.get("isDone"):
                event_data["isDone"] = True
            if delta.get("temp:isError") or delta.get("isError"):
                event_data["isError"] = True

        event_id = str(uuid.uuid4())
        
        # STEP 3: Atomic Batch Write
        def _commit_batch() -> None:
            batch = self._db.batch()
            
            # A. Write Event Document
            events_coll = self._events_collection_ref(session.app_name, session.id)
            batch.set(events_coll.document(event_id), {
                "payload": event_data,
                "timestamp": firestore.SERVER_TIMESTAMP,
                "eventId": event_id,
            })

            # B. Write State Updates
            state = dict(session.state) if session.state else {}
            app_state, user_state, session_state = _split_state_by_scope(state)
            
            # Session State
            session_ref = self._session_doc_ref(session.app_name, session.id)
            batch.set(session_ref, {
                "state": _sanitize_state_for_firestore(session_state),
                "updatedAt": firestore.SERVER_TIMESTAMP,
                "lastUpdateTime": time.time(),
            }, merge=True)

            # App State (Optional)
            if app_state:
                batch.set(self._app_state_ref(session.app_name), 
                          _sanitize_state_for_firestore(app_state), merge=True)

            # User State (Optional)
            if user_state:
                batch.set(self._user_state_ref(session.app_name, session.user_id),
                          _sanitize_state_for_firestore(user_state), merge=True)

            batch.commit()

        await asyncio.to_thread(_commit_batch)

        logger.debug(
            "Appended event %s to session %s with atomic state sync",
            event_id, session.id
        )
        return processed_event
