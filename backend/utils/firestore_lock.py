"""
Distributed Lock implementation for Multi-Agent Transactional Safety (Phase 10).
Uses Google Cloud Firestore transactions to acquire and release locks globally,
preventing race conditions when multiple agents try to modify the same resource
(e.g., Company Config, or a specific user's memory state) concurrently.
"""

import asyncio
import logging
import time
from typing import Optional
from google.cloud import firestore  # type: ignore[import-untyped]
from google.api_core.exceptions import Aborted

logger = logging.getLogger(__name__)

_db: Optional[firestore.Client] = None

def _get_db() -> firestore.Client:
    global _db
    if _db is None:
        _db = firestore.Client()
    return _db

class FirestoreDistributedLock:
    """A distributed lock backed by Firestore."""
    
    def __init__(self, lock_id: str, timeout_seconds: int = 30):
        self.lock_id = lock_id
        self.timeout_seconds = timeout_seconds
        self.collection_name = "system_locks"
        self._acquired = False

    async def acquire(self) -> bool:
        """Attempt to acquire the lock. Blocks until acquired or timeout."""
        start_time = time.time()
        
        def _attempt_lock():
            db = _get_db()
            doc_ref = db.collection(self.collection_name).document(self.lock_id)
            
            @firestore.transactional
            def _tx_acquire(transaction):
                snapshot = doc_ref.get(transaction=transaction)
                now = time.time()
                
                if snapshot.exists:
                    data = snapshot.to_dict()
                    expires_at = data.get("expires_at", 0)
                    
                    if now < expires_at:
                        # Lock is currently held and not expired
                        return False
                        
                # Acquire or steal expired lock
                transaction.set(doc_ref, {
                    "acquired_at": now,
                    "expires_at": now + self.timeout_seconds,
                    "status": "locked"
                })
                return True

            try:
                # Firestore client creates a new transaction
                tx = db.transaction()
                return _tx_acquire(tx)
            except Aborted:
                return False
                
        while True:
            if time.time() - start_time > self.timeout_seconds:
                logger.warning(f"Timeout waiting for lock: {self.lock_id}")
                return False
                
            success = await asyncio.to_thread(_attempt_lock)
            if success:
                self._acquired = True
                logger.debug(f"Lock acquired: {self.lock_id}")
                return True
                
            # Wait before retrying
            await asyncio.sleep(0.5)

    async def release(self):
        """Release the lock."""
        if not self._acquired:
            return
            
        def _attempt_release():
            db = _get_db()
            doc_ref = db.collection(self.collection_name).document(self.lock_id)
            doc_ref.delete()
            
        await asyncio.to_thread(_attempt_release)
        self._acquired = False
        logger.debug(f"Lock released: {self.lock_id}")

    async def __aenter__(self):
        acquired = await self.acquire()
        if not acquired:
            raise TimeoutError(f"Could not acquire lock: {self.lock_id}")
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        await self.release()
