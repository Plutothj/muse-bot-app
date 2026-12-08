import { getDb } from './schema';

/**
 * Cache for the drawer spaces.
 *
 * The app used to render an empty shell until five requests finished, so a cold
 * start or a flaky connection showed blank tabs. Each space now has a local
 * snapshot that renders immediately and is overwritten when the server answers.
 *
 * Every read degrades to "no cache" when expo-sqlite is missing from the binary
 * (an older dev-client build, for instance) instead of throwing into a render.
 */

export type SpaceName = 'ideas' | 'goals' | 'feed' | 'artifacts' | 'workflows' | 'threads';

/** Returns the cached array, or null when nothing has been stored yet. */
export async function readSpace<T>(space: SpaceName): Promise<T[] | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM space_cache WHERE space = ?',
      space,
    );
    if (!row) return null;
    const parsed = JSON.parse(row.payload_json);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    // No database (or corrupt row): fall through to the network path.
    return null;
  }
}

export async function writeSpace<T>(space: SpaceName, items: T[]): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO space_cache (space, payload_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(space) DO UPDATE SET
         payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
      space,
      JSON.stringify(items),
      new Date().toISOString(),
    );
  } catch {
    // Caching is best-effort; the screen already has the data in memory.
  }
}

export async function spaceCacheAge(space: SpaceName): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ updated_at: string }>(
      'SELECT updated_at FROM space_cache WHERE space = ?',
      space,
    );
    return row?.updated_at ?? null;
  } catch {
    return null;
  }
}

export async function clearSpaceCache(): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync('DELETE FROM space_cache');
  } catch {
    // Nothing to clear when there is no database.
  }
}
