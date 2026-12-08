import * as SQLite from 'expo-sqlite';

/**
 * Local SQLite store.
 *
 * MMKV was the only local store before this, which meant every message lived in
 * one JSON blob that had to be fully deserialized to show a single thread. That
 * degrades badly past a few hundred messages and cannot support paging or
 * offline queues.
 *
 * Four concerns live here, matching the four things the app actually needs to
 * survive a cold start or a network drop:
 *   1. messages      — per-thread chat history, pageable
 *   2. outbox        — messages queued while offline, retried on reconnect
 *   3. space_cache   — ideas/goals/feed/artifacts snapshots for instant render
 *   4. context_queue — device context events awaiting upload
 */

const DB_NAME = 'muse.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/** Opens (once) and migrates the local database. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  dbPromise ??= (async () => {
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
    `);
    return db;
  })();
  return dbPromise;
}

/** Test/repair hook: drops every table and re-runs the migration. */
export async function resetLocalDb(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    DROP TABLE IF EXISTS messages;
    DROP TABLE IF EXISTS outbox;
    DROP TABLE IF EXISTS space_cache;
    DROP TABLE IF EXISTS context_queue;
  `);
  dbPromise = null;
  await getDb();
}
