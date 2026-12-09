import { AppState, type AppStateStatus } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { useContextStore } from '@/src/store/useContextStore';
import {
  enqueueContextEvent,
  listContextEvents,
  markContextFailure,
  removeContextEvents,
} from '@/src/db/contextQueue';
import type { ContextEventEnvelope } from '@/src/types/context';

/**
 * Batched, idempotent upload of device context events.
 *
 * The edge never streams raw sensor data: `ContextEngine` reduces it to
 * semantic transitions (geofence.enter, activity.ended, …) and parks them in
 * MMKV. This module is the only thing that pushes them upstream, flushing:
 *
 *  - right after a scenario fires,
 *  - when the app returns to the foreground,
 *  - and on a slow timer as a safety net.
 *
 * Every envelope carries a client-generated `eventId`, so a batch that is
 * retried after a partial failure is deduped server-side.
 */

const FLUSH_INTERVAL_MS = 60_000;
const MAX_BATCH = 50;

/** In-flight guard so a foreground event and the timer never double-post. */
let inFlight = false;

type SyncResponse = { ok?: boolean; accepted?: number; deduped?: number };

/**
 * Uploads every queued event. Resolves with `{ ok, sent }`; on failure the
 * queue is left intact so the next attempt retries it.
 */
export async function flushContextEvents(): Promise<{ ok: boolean; sent: number }> {
  if (inFlight) return { ok: true, sent: 0 };

  const state = useContextStore.getState();
  // Source of truth is SQLite: MMKV held the queue in one array that was
  // rewritten on every append and hard-truncated at 200, so events were lost.
  const queued = await listContextEvents(MAX_BATCH);
  const batch = queued.map((item) => {
    // Preserve snapshotDelta packed under `__snapshotDelta` so cloud ingest
    // receives both the semantic event and its location/state delta.
    const { __snapshotDelta, ...cleanPayload } = (item.payload ?? {}) as Record<string, unknown>;
    return {
      eventId: item.eventId,
      type: item.type,
      occurredAt: item.occurredAt,
      payload: cleanPayload,
      ...(__snapshotDelta && typeof __snapshotDelta === 'object'
        ? { snapshotDelta: __snapshotDelta }
        : {}),
    };
  });
  if (batch.length === 0) {
    // Keep the badge honest even when the queue drained earlier.
    if (state.sync.pending !== 0) {
      useContextStore.setState((prev) => ({
        sync: { ...prev.sync, pending: 0, online: true, lastSyncedAt: new Date().toISOString() },
      }));
    }
    return { ok: true, sent: 0 };
  }

  inFlight = true;
  try {
    const result = await apiFetch<SyncResponse>('/v1/context/events', {
      method: 'POST',
      body: { events: batch, snapshot: state.snapshot },
      timeoutMs: 12_000,
    });

    // Drop only what we actually sent: events appended while the request was
    // in flight must survive.
    const sentIds = batch.map((event) => event.eventId);
    await removeContextEvents(sentIds);
    const remaining = await listContextEvents(MAX_BATCH);
    useContextStore.setState((prev) => ({
      events: prev.events.filter((event) => !sentIds.includes(event.eventId)),
      sync: {
        online: true,
        pending: remaining.length,
        lastSyncedAt: new Date().toISOString(),
      },
    }));

    return { ok: true, sent: batch.length };
  } catch (error) {
    // Bump attempts so a permanently rejected event cannot retry forever.
    const message = error instanceof Error ? error.message : 'upload failed';
    await Promise.all(batch.map((event) => markContextFailure(event.eventId, message))).catch(
      () => undefined,
    );
    useContextStore.setState((prev) => ({
      sync: { ...prev.sync, online: false, pending: prev.events.length },
    }));
    return { ok: false, sent: 0 };
  } finally {
    inFlight = false;
  }
}

/**
 * Same snapshot push, used after a sensor sync so the cloud store is not a
 * minute behind what the device already knows.
 */
export async function pushContextSnapshot(): Promise<boolean> {
  const { snapshot } = useContextStore.getState();
  try {
    await apiFetch('/v1/context/snapshot', {
      method: 'POST',
      body: { snapshot },
      timeoutMs: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Queues an event locally and kicks off a flush. Callers use this instead of
 * touching the store directly so the upload is never forgotten.
 */
export function recordContextEvent(events: ContextEventEnvelope[]): void {
  if (events.length === 0) return;
  useContextStore.setState((prev) => ({
    events: [...events, ...prev.events].slice(0, 200),
    sync: { ...prev.sync, pending: prev.events.length + events.length },
  }));

  // Persist first (preserving snapshotDelta), then flush immediately.
  void (async () => {
    for (const event of events) {
      const payloadWithDelta: Record<string, unknown> = {
        ...(event.payload ?? {}),
        ...(event.snapshotDelta && Object.keys(event.snapshotDelta).length > 0
          ? { __snapshotDelta: event.snapshotDelta }
          : {}),
      };
      await enqueueContextEvent({
        eventId: event.eventId,
        type: event.type,
        payload: payloadWithDelta,
        occurredAt: event.occurredAt,
      });
    }
    await flushContextEvents();
  })().catch((error) => console.warn('[contextSync] enqueue failed', error));
}

let started = false;

/**
 * Wires the flush triggers. Idempotent — call it once from the root layout.
 */
export function startContextSync(): () => void {
  if (started) return () => undefined;
  started = true;

  const onAppState = (next: AppStateStatus) => {
    if (next === 'active') {
      void flushContextEvents();
      void pushContextSnapshot();
    }
  };

  const subscription = AppState.addEventListener('change', onAppState);
  const timer = setInterval(() => {
    void flushContextEvents();
  }, FLUSH_INTERVAL_MS);

  // Catch whatever was queued before the last kill.
  void flushContextEvents();

  return () => {
    started = false;
    subscription.remove();
    clearInterval(timer);
  };
}
