import type * as SQLiteTypes from 'expo-sqlite';

/**
 * Local SQLite store.
 *
 * MMKV was the only local store before this, which meant every message lived in
 * one JSON blob that had to be fully deserialized to show a single thread. That
 * degrades badly past a few hundred messages and cannot support paging or
 * offline queues.
 *
 * expo-sqlite is resolved lazily and typed loosely on purpose: it is a native
 * module, so importing it eagerly at module scope crashes the whole store (and
 * therefore the app) on any binary that predates the dependency — including
 * every dev-client build made before it was added. Callers treat a missing
 * module as "no local cache" rather than an error.
 */

type SQLiteModule = typeof SQLiteTypes;

let sqliteModule: SQLiteModule | null = null;
let sqliteLoadFailed = false;

/** Returns the native module, or null when the build does not bundle it. */
export function getSQLite(): SQLiteModule | null {
  if (sqliteModule) return sqliteModule;
  if (sqliteLoadFailed) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    sqliteModule = require('expo-sqlite') as SQLiteModule;
    return sqliteModule;
  } catch (error) {
    sqliteLoadFailed = true;
    console.warn('[db] expo-sqlite unavailable; running without local cache', error);
    return null;
  }
}

/*
 * Four concerns live here, matching the four things the app actually needs to
 * survive a cold start or a network drop:
 *   1. messages      — per-thread chat history, pageable
 *   2. outbox        — messages queued while offline, retried on reconnect
 *   3. space_cache   — ideas/goals/feed/artifacts snapshots for instant render
 *   4. context_queue — device context events awaiting upload
 */

const DB_NAME = 'muse.db';

let dbPromise: Promise<SQLiteTypes.SQLiteDatabase> | null = null;

/**
 * Opens (once) and migrates the local database.
 *
 * Rejects when expo-sqlite is not in the binary; callers catch and continue
 * without a cache.
 */
export function getDb(): Promise<SQLiteTypes.SQLiteDatabase> {
  dbPromise ??= (async () => {
    const SQLite = getSQLite();
    if (!SQLite) throw new Error('expo-sqlite is not available in this build');
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    // WAL keeps reads from blocking the write that streams a reply.
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY NOT NULL,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT,
        payload_json TEXT,
        created_at TEXT NOT NULL,
        is_proactive INTEGER DEFAULT 0,
        delivery_state TEXT,
        synced INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread_time
        ON messages(thread_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY NOT NULL,
        thread_id TEXT NOT NULL,
        text TEXT NOT NULL,
        client_message_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_created ON outbox(created_at ASC);

      CREATE TABLE IF NOT EXISTS space_cache (
        space TEXT PRIMARY KEY NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_queue (
        event_id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_context_queue_time
        ON context_queue(occurred_at ASC);

      -- Shopping lists the agent creates via device.create_shopping_checklist.
      -- Previously that tool just showed a hardcoded Alert, so nothing the model
      -- "created" survived.
      CREATE TABLE IF NOT EXISTS checklists (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        items_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- L0 notification extraction. Raw notification text is processed on the
      -- phone and only structured fields are stored here; the context sync never
      -- uploads this table.
      CREATE TABLE IF NOT EXISTS local_notifications (
        id TEXT PRIMARY KEY NOT NULL,
        notification_key TEXT NOT NULL,
        app TEXT NOT NULL,
        title TEXT,
        text TEXT,
        category TEXT NOT NULL,
        importance TEXT NOT NULL,
        payload_json TEXT,
        posted_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_local_notifications_time
        ON local_notifications(posted_at DESC);
    `);
    return db;
  })();
  return dbPromise;
}

/**
 * Serialises writes on the shared connection.
 *
 * expo-sqlite hands every caller the same connection, so a batch wrapped in
 * `withTransactionAsync` and a concurrent single-row write collide with
 *   "cannot start a transaction within a transaction"
 * and the loser's changes are silently dropped. Queueing guarantees at most one
 * statement or transaction is in flight.
 */
let writeChain: Promise<unknown> = Promise.resolve();

export function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeChain.then(task, task);
  // Keep the chain usable after a rejected task.
  writeChain = next.catch(() => undefined);
  return next;
}

/** Test/repair hook: drops every table and re-runs the migration. */
export async function resetLocalDb(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    DROP TABLE IF EXISTS messages;
    DROP TABLE IF EXISTS outbox;
    DROP TABLE IF EXISTS space_cache;
    DROP TABLE IF EXISTS context_queue;
    DROP TABLE IF EXISTS local_notifications;
  `);
  dbPromise = null;
  await getDb();
}
