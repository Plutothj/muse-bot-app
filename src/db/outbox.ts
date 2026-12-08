import { getDb, serializeWrite } from './schema';

/**
 * Offline outbox.
 *
 * A message composed without connectivity is written here first, so it survives
 * an app restart and can be retried. `clientMessageId` makes the retry
 * idempotent: the server (and this table) can dedupe a message that was actually
 * delivered but whose acknowledgement was lost.
 */

export type OutboxItem = {
  id: string;
  threadId: string;
  text: string;
  clientMessageId: string;
  createdAt: string;
  attempts: number;
  lastError?: string;
};

type Row = {
  id: string;
  thread_id: string;
  text: string;
  client_message_id: string;
  created_at: string;
  attempts: number;
  last_error: string | null;
};

function fromRow(row: Row): OutboxItem {
  return {
    id: row.id,
    threadId: row.thread_id,
    text: row.text,
    clientMessageId: row.client_message_id,
    createdAt: row.created_at,
    attempts: row.attempts,
    lastError: row.last_error ?? undefined,
  };
}

export async function enqueueOutbox(input: {
  threadId: string;
  text: string;
  clientMessageId: string;
}): Promise<OutboxItem> {
  return serializeWrite(async () => {
    const db = await getDb();
    const item: OutboxItem = {
      id: `outbox-${input.clientMessageId}`,
      threadId: input.threadId,
      text: input.text,
      clientMessageId: input.clientMessageId,
      createdAt: new Date().toISOString(),
      attempts: 0,
    };

    await db.runAsync(
      `INSERT INTO outbox (id, thread_id, text, client_message_id, created_at, attempts)
       VALUES (?, ?, ?, ?, ?, 0)
       ON CONFLICT(id) DO NOTHING`,
      item.id,
      item.threadId,
      item.text,
      item.clientMessageId,
      item.createdAt,
    );
    return item;
  });
}

/** Oldest first: a queue must preserve the user's typing order. */
export async function listOutbox(limit = 50): Promise<OutboxItem[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM outbox ORDER BY created_at ASC LIMIT ?',
    Math.min(Math.max(limit, 1), 200),
  );
  return rows.map(fromRow);
}

export async function removeOutbox(id: string): Promise<void> {
  return serializeWrite(async () => {
  const db = await getDb();
  await db.runAsync('DELETE FROM outbox WHERE id = ?', id);
  });
}

export async function markOutboxFailure(id: string, error: string): Promise<void> {
  return serializeWrite(async () => {
  const db = await getDb();
  await db.runAsync(
    'UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?',
    error.slice(0, 300),
    id,
  );
  });
}

export async function outboxCount(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outbox');
  return row?.n ?? 0;
}
