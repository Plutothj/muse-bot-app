import { getDb, serializeWrite } from './schema';

/**
 * Durable queue for device context events.
 *
 * Geofence exits, activity changes and battery events are produced on the phone
 * and uploaded in batches. Keeping them in MMKV meant the whole queue was
 * rewritten on every append; SQLite makes appends O(1) and lets the uploader
 * delete only what the server acknowledged.
 */

export type QueuedContextEvent = {
  eventId: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: string;
  attempts: number;
  lastError?: string;
};

type Row = {
  event_id: string;
  type: string;
  payload_json: string;
  occurred_at: string;
  attempts: number;
  last_error: string | null;
};

function fromRow(row: Row): QueuedContextEvent {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json);
  } catch {
    // Drop malformed payloads rather than crashing the flush loop.
  }
  return {
    eventId: row.event_id,
    type: row.type,
    payload,
    occurredAt: row.occurred_at,
    attempts: row.attempts,
    lastError: row.last_error ?? undefined,
  };
}

/** Server dedupes by eventId, so inserting the same event twice is harmless. */
export async function enqueueContextEvent(event: {
  eventId: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}): Promise<void> {
  return serializeWrite(async () => {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO context_queue (event_id, type, payload_json, occurred_at, attempts)
       VALUES (?, ?, ?, ?, 0)
       ON CONFLICT(event_id) DO NOTHING`,
      event.eventId,
      event.type,
      JSON.stringify(event.payload ?? {}),
      event.occurredAt,
    );
  });
}

export async function listContextEvents(limit = 50): Promise<QueuedContextEvent[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    `SELECT * FROM context_queue WHERE attempts < 5 ORDER BY occurred_at ASC LIMIT ?`,
    Math.min(Math.max(limit, 1), 200),
  );
  return rows.map(fromRow);
}

export async function removeContextEvents(eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  return serializeWrite(async () => {
    const db = await getDb();
    const placeholders = eventIds.map(() => '?').join(', ');
    await db.runAsync(`DELETE FROM context_queue WHERE event_id IN (${placeholders})`, ...eventIds);
  });
}

export async function markContextFailure(eventId: string, error: string): Promise<void> {
  return serializeWrite(async () => {
    const db = await getDb();
    await db.runAsync(
      'UPDATE context_queue SET attempts = attempts + 1, last_error = ? WHERE event_id = ?',
      error.slice(0, 300),
      eventId,
    );
  });
}

export async function contextQueueCount(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM context_queue');
  return row?.n ?? 0;
}

/** Drops events that exhausted their retries, to stop unbounded growth. */
export async function pruneDeadContextEvents(maxAttempts = 5): Promise<number> {
  return serializeWrite(async () => {
    const db = await getDb();
    const result = await db.runAsync('DELETE FROM context_queue WHERE attempts >= ?', maxAttempts);
    return result.changes ?? 0;
  });
}
