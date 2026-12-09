import type { L0Category, L0Importance } from '@/src/ai/local/l0Extractors';

import { getDb, serializeWrite } from './schema';

/**
 * Local-only notification inbox.
 *
 * These rows never enter the context queue or the cloud sync: they are the
 * on-phone result of the L0 extractor, kept so a future UI or query can use
 * "you have a parcel pickup code" without re-reading the notification shade.
 */

export type LocalNotificationRecord = {
  id: string;
  notificationKey: string;
  app: string;
  title?: string;
  text: string;
  category: L0Category;
  importance: L0Importance;
  payload?: unknown;
  postedAt: string;
};

type Row = {
  id: string;
  notification_key: string;
  app: string;
  title: string | null;
  text: string | null;
  category: string;
  importance: string;
  payload_json: string | null;
  posted_at: string;
};

function fromRow(row: Row): LocalNotificationRecord {
  let payload: unknown;
  if (row.payload_json) {
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = undefined;
    }
  }
  return {
    id: row.id,
    notificationKey: row.notification_key,
    app: row.app,
    title: row.title ?? undefined,
    text: row.text ?? '',
    category: row.category as L0Category,
    importance: row.importance as L0Importance,
    payload,
    postedAt: row.posted_at,
  };
}

/** Insert-or-update; a notification can be edited by its app in place. */
export async function upsertLocalNotifications(
  records: LocalNotificationRecord[],
): Promise<number> {
  if (records.length === 0) return 0;
  return serializeWrite(async () => {
    const db = await getDb();
    let written = 0;
    for (const record of records) {
      await db.runAsync(
        `INSERT INTO local_notifications
          (id, notification_key, app, title, text, category, importance, payload_json, posted_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           text = excluded.text,
           category = excluded.category,
           importance = excluded.importance,
           payload_json = excluded.payload_json`,
        record.id,
        record.notificationKey,
        record.app,
        record.title ?? null,
        record.text,
        record.category,
        record.importance,
        record.payload ? JSON.stringify(record.payload) : null,
        record.postedAt,
        new Date().toISOString(),
      );
      written += 1;
    }
    return written;
  });
}

export async function listLocalNotifications(limit = 50): Promise<LocalNotificationRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM local_notifications ORDER BY posted_at DESC LIMIT ?',
    Math.min(Math.max(limit, 1), 200),
  );
  return rows.map(fromRow);
}

export async function countLocalNotifications(category?: L0Category): Promise<number> {
  const db = await getDb();
  const row = category
    ? await db.getFirstAsync<{ n: number }>(
        'SELECT COUNT(*) AS n FROM local_notifications WHERE category = ?',
        category,
      )
    : await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM local_notifications');
  return row?.n ?? 0;
}
