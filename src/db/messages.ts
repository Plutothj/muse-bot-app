import type { ChatMessage } from '@/src/types/muse';
import { getDb, serializeWrite } from './schema';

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
    parentMessageId,
    toolSteps,
    approval,
    browserLive,
    artifact,
    a2uiSurfaceId,
    plan,
    workflow,
    isStreaming,
    proactiveSource,
    attachmentNames,
    attachmentUris,
    reasoning,
  } = message;

  const payload = {
    parentMessageId,
    toolSteps,
    approval,
    browserLive,
    artifact,
    a2uiSurfaceId,
    plan,
    workflow,
    isStreaming,
    proactiveSource,
    attachmentNames,
    attachmentUris,
    reasoning,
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
  let payload: Partial<ChatMessage> = {};
  try {
    payload = (row.payload_json ? JSON.parse(row.payload_json) : {}) as Partial<ChatMessage>;
  } catch {
    // Corrupt payload must not take down the thread view.
  }

  // A persisted `running` step can only mean the process died mid-call: no
  // live turn survives a restart. Rendering it as running left a spinner that
  // never settled, so hydration treats it as interrupted.
  if (Array.isArray(payload.toolSteps)) {
    payload = {
      ...payload,
      toolSteps: payload.toolSteps.map((step) =>
        step.status === 'running' ? { ...step, status: 'error' as const } : step,
      ),
    };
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
    ...payload,
  };
}

/**
 * Repairs tool steps left `running` by a killed process.
 *
 * The read path already hides them from the UI; this makes SQLite match so the
 * E2E database audit does not keep flagging rows that can never settle.
 */
export async function finalizeInterruptedToolSteps(): Promise<number> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; payload_json: string | null }>(
    `SELECT id, payload_json FROM messages WHERE payload_json LIKE '%"status":"running"%'`,
  );

  let updated = 0;
  for (const row of rows) {
    let payload: Record<string, unknown>;
    try {
      payload = (row.payload_json ? JSON.parse(row.payload_json) : {}) as Record<string, unknown>;
    } catch {
      continue;
    }
    const steps = payload.toolSteps;
    if (!Array.isArray(steps)) continue;

    let changed = false;
    const next = steps.map((step) => {
      const status = (step as { status?: string } | null)?.status;
      if (status !== 'running') return step;
      changed = true;
      return { ...(step as Record<string, unknown>), status: 'error' };
    });
    if (!changed) continue;

    await serializeWrite(() =>
      db.runAsync('UPDATE messages SET payload_json = ? WHERE id = ?', [
        JSON.stringify({ ...payload, toolSteps: next }),
        row.id,
      ]),
    );
    updated += 1;
  }
  return updated;
}

const UPSERT_SQL = `INSERT INTO messages (id, thread_id, role, kind, content, payload_json, created_at, is_proactive, delivery_state)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET
     content = excluded.content,
     payload_json = excluded.payload_json,
     kind = excluded.kind,
     delivery_state = excluded.delivery_state`;

function upsertArgs(message: ChatMessage) {
  const row = toRow(message);
  return [
    row.id,
    row.threadId,
    row.role,
    row.kind,
    row.content,
    row.payload,
    row.createdAt,
    row.isProactive,
    row.deliveryState,
  ] as const;
}

/** Inserts or replaces one message (stream updates rewrite the same row). */
export async function saveMessage(message: ChatMessage): Promise<void> {
  return serializeWrite(async () => {
    const db = await getDb();
    await db.runAsync(UPSERT_SQL, ...upsertArgs(message));
  });
}

export async function saveMessages(messages: ChatMessage[]): Promise<void> {
  if (messages.length === 0) return;
  return serializeWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      for (const message of messages) {
        await db.runAsync(UPSERT_SQL, ...upsertArgs(message));
      }
    });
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

/**
 * One-time cleanup for the pre-fix message-id split.
 *
 * Before the backend reused the client user id and injected the SSE message
 * id, every turn was stored twice:
 *   - local/stream copy: `user-<ts>` or a nanoid assistant id
 *   - server history row: `msg-<uuid>` / `msg-<uuid>-user`
 * Delete the non-`msg-` mirror when a `msg-` sibling with the same thread,
 * role and exact text exists within two minutes. Keeping the server row means
 * a later `/v1/messages` merge finds it by id and does not add a third copy.
 *
 * The 120s window covers the old write-time gap (the local assistant row was
 * created at stream completion, the server row at request time). A genuinely
 * repeated message still survives because its own `msg-` row is kept.
 *
 * Guarded by `PRAGMA user_version`; runs once per install.
 */
export async function dedupeLegacyMessageMirrors(): Promise<number> {
  return serializeWrite(async () => {
    const db = await getDb();
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if ((version?.user_version ?? 0) >= 1) return 0;

    const result = await db.runAsync(`
      DELETE FROM messages
      WHERE kind = 'text'
        AND id NOT LIKE 'msg-%'
        AND EXISTS (
          SELECT 1 FROM messages AS server
          WHERE server.kind = 'text'
            AND server.id LIKE 'msg-%'
            AND server.thread_id = messages.thread_id
            AND server.role = messages.role
            AND server.content = messages.content
            AND ABS(
              strftime('%s', server.created_at) - strftime('%s', messages.created_at)
            ) <= 120
        )
    `);
    await db.execAsync('PRAGMA user_version = 1');
    return result.changes;
  });
}

/** Rough storage footprint, for the diagnostics screen. */
export async function messageStats(): Promise<{ total: number; threads: number }> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number; threads: number }>(
    'SELECT COUNT(*) AS total, COUNT(DISTINCT thread_id) AS threads FROM messages',
  );
  return { total: row?.total ?? 0, threads: row?.threads ?? 0 };
}
