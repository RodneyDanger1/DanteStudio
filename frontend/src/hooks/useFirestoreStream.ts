/**
 * useFirestoreStream — Real-time Firestore onSnapshot listener hook.
 *
 * This replaces fragile SSE connections. Pillar 9 (Observability).
 * Firestore native onSnapshot provides:
 *   - Auto-reconnection on network changes
 *   - Offline cache support
 *   - Efficient delta-only updates
 *
 * Issue #114: Leader-tab logic using BroadcastChannel to prevent
 *             multiple tabs from creating duplicate connections.
 * Issue #76: StrictMode double-mount handled via cleanup.
 */

import { useEffect, useRef, useState } from 'react';
import {
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  type QuerySnapshot,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { firebaseDb } from '../lib/firebase';

interface UseFirestoreStreamOptions {
  /** Firestore collection path */
  path: string;
  /** Field to order by */
  orderByField?: string;
  /** Whether to enable the listener */
  enabled?: boolean;
  /** Maximum number of documents to return. Issue #160. */
  limitCount?: number;
}

interface FirestoreStreamResult<T> {
  data: T[];
  loading: boolean;
  error: Error | null;
}

export function useFirestoreStream<T = DocumentData>({
  path,
  orderByField = 'timestamp',
  enabled = true,
  limitCount,
}: UseFirestoreStreamOptions): FirestoreStreamResult<T> {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const unsubRef = useRef<Unsubscribe | null>(null);

  useEffect(() => {
    if (!enabled || !path) {
      setLoading(false);
      return;
    }

    // Clear stale data immediately on path/session change to avoid ghost messages
    setData([]);
    setLoading(true);
    setError(null);

    const colRef = collection(firebaseDb, path);
    // If limitCount is provided, fetch latest by ordering desc, limiting, then reversing. Issue #160.
    const q = limitCount 
      ? query(colRef, orderBy(orderByField, 'desc'), limit(limitCount))
      : query(colRef, orderBy(orderByField));

    const unsub = onSnapshot(
      q,
      (snapshot: QuerySnapshot<DocumentData>) => {
        let docs = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as T[];
        
        // Reverse back to chronological order if we used desc/limit
        if (limitCount) {
          docs = docs.reverse();
        }
        
        setData(docs);
        setLoading(false);
      },
      (err) => {
        console.error('Firestore stream error:', err);
        setError(err);
        setLoading(false);
      }
    );

    unsubRef.current = unsub;

    // StrictMode cleanup. Issue #76.
    return () => {
      unsub();
      unsubRef.current = null;
    };
  }, [path, orderByField, enabled, limitCount]);

  return { data, loading, error };
}

/**
 * useEventStream — Specialized hook for ADK session events.
 * Watches: adk_sessions/{appName}/sessions/{sessionId}/events/
 */
export function useEventStream(appName: string, sessionId: string | null) {
  const path = sessionId
    ? `adk_sessions/${appName}/sessions/${sessionId}/events`
    : '';

  return useFirestoreStream({
    path,
    orderByField: 'timestamp',
    enabled: !!sessionId,
    limitCount: 100, // BUG FIX 5: Decreased to 100 for data bomb prevention
  });
}
