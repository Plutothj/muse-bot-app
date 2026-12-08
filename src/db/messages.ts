import type { ChatMessage } from '@/src/types/muse';
import { getDb } from './schema';

/**
 * Chat message persistence.
 *
 * One row per message instead of one giant JSON array: opening a thread reads
 * only that thread, and paging is a WHERE clause rather than slicing an array
 * that the whole app already paid to deserialize.
 */

type MessageRow = {
  id: string;
  thread_id: string;
  role: string;
  kind: string;
  content: string | null;
  payload_json: string | null;
  created_at: string;
  is_proactive: number | null;
  delivery_state: string | null;
};

/** Fields that do not fit the flat columns ride in `payload_json`. */
function toRow(message: ChatMessage) {
  const {
    id,
    threadId,
    role,
    kind,
    content,
    createdAt,
    isProactive,
    deliveryState,
    toolSteps,
    approval,
    browserLive,
    artifact,
    a2uiSurfaceId,
    plan,
    workflow,
    isStreaming,
    proactiveSource,
  } = message;

  const payload = {
    toolSteps,
    approval,
    browserLive,
    artifact,
    a2uiSurfaceId,
    plan,
    workflow,
    isStreaming,
    proactiveSource,
  };

  return {
    id,
    threadId,
    role,
    kind,
    content: content ?? null,
    payload: JSON.stringify(payload),
    createdAt,
    isProactive: isProactive ? 1 : 0,
    deliveryState: deliveryState ?? null,
  };
}

function fromRow(row: MessageRow): ChatMessage {
  let payload: Record<string, unknown> = {};
  try {
    payload = row.payload_json ? JSON.parse(row.payload_json) : {};
  } catch {
    // Corrupt payload must not take down the thread view.
  }

  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role as ChatMessage['role'],
    kind: row.kind as ChatMessage['kind'],
    content: row.content ?? undefined,
    createdAt: row.created_at,
    isProactive: Number(row.is_proactive ?? 0) === 1,
    deliveryState: (row.delivery_state as ChatMessage['deliveryState']) ?? undefined,
    ...(payload as Partial<ChatMessage>),
  };
}

/** Inserts or replaces one message (stream updates rewrite the same row). */
export async function saveMessage(message: ChatMessage): Promise<void> {
  const db = await getDb();
  const row = toRow(message);
  await db.runAsync(
    `INSERT INTO messages (id, thread_id, role, kind, content, payload_json, created_at, is_proactive, delivery_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       content = excluded.content,
       payload_json = excluded.payload_json,
       kind = excluded.kind,
       delivery_state = excluded.delivery_state`,
    row.id,
    row.threadId,
    row.role,
    row.kind,
    row.content,
    row.payload,
    row.createdAt,
    row.isProactive,
    row.deliveryState,
  );
}

export async function saveMessages(messages: ChatMessage[]): Promise<void> {
  if (messages.length === 0) return;
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const message of messages) {
      const row = toRow(message);
      await db.runAsync(
        `INSERT INTO messages (id, thread_id, role, kind, content, payload_json, created_at, is_proactive, delivery_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           content = excluded.content,
           payload_json = excluded.payload_json,
           kind = excluded.kind,
           delivery_state = excluded.delivery_state`,
        row.id,
        row.threadId,
        row.role,
        row.kind,
        row.content,
        row.payload,
        row.createdAt,
        row.isProactive,
        row.deliveryState,
      );
    }
  });
}

/** Newest-first page for one thread, returned oldest-first for rendering. */
export async function loadMessages(input: {
  threadId: string;
  limit?: number;
  before?: string;
}): Promise<ChatMessage[]> {
  const db = await getDb();
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);

  const rows = input.before
    ? await db.getAllAsync<MessageRow>(
        `SELECT * FROM messages WHERE thread_id = ? AND created_at < ?
         ORDER BY created_at DESC LIMIT ?`,
        input.threadId,
        input.before,
        limit,
      )
    : await db.getAllAsync<MessageRow>(
        `SELECT * FROM messages WHERE thread_id = ?
         ORDER BY created_at DESC LIMIT ?`,
        input.threadId,
        limit,
      );

  return rows.map(fromRow).reverse();
}

export async function deleteThreadMessages(threadId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM messages WHERE thread_id = ?', threadId);
}

export async function deleteMessage(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM messages WHERE id = ?', id);
}

/** Rough storage footprint, for the diagnostics screen. */
export async function messageStats(): Promise<{ total: number; threads: number }> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number; threads: number }>(
    'SELECT COUNT(*) AS total, COUNT(DISTINCT thread_id) AS threads FROM messages',
  );
  return { total: row?.total ?? 0, threads: row?.threads ?? 0 };
}
