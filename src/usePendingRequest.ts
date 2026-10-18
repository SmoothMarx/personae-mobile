/**
 * 0.16.0 W1 — the thread's view of the module-level request store.
 *
 * `subscribeLiveRequests` exists because the socket lives in ONE backend instance while the roster and
 * the thread are different components; this hook is the React binding to it. It reads through the
 * backend's own `pendingRequestFor` so a screen never touches the store directly.
 *
 * It re-reads on EVERY published change (add / lock / cancel / settle) — which is what makes the amber
 * dot and the card follow the live request rather than a poll.
 */

import { useEffect, useState } from 'react';

import type { Backend } from './api/backend';
import { subscribeLiveRequests } from './api/backend';
import type { PendingRequest } from './logic/requests';

export function usePendingRequest(backend: Backend, sessionId: string): PendingRequest | null {
  const [request, setRequest] = useState<PendingRequest | null>(() => backend.pendingRequestFor(sessionId));

  useEffect(() => {
    setRequest(backend.pendingRequestFor(sessionId));
    const off = subscribeLiveRequests(() => {
      setRequest(backend.pendingRequestFor(sessionId));
    });
    return off;
  }, [backend, sessionId]);

  return request;
}
