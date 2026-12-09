import type { ChatMessage } from '@/src/types/muse';
import { deleteMessage, loadMessages, saveMessage, saveMessages } from '@/src/db/messages';
import { collapseOvertakenChoiceCards } from '@/src/services/choiceCards';

/**
 * Bridges the in-memory store to SQLite.
 *
 * The store stays synchronous for rendering, but every mutation is mirrored to
 * disk so a cold start can rebuild a thread without the server. Reads are
 * paginated per thread, which is the whole point of moving off one MMKV blob.
 */

/** Persists one message; fire-and-forget so UI never waits on disk. */
export function persistMessage(message: ChatMessage): void {
  void saveMessage(message).catch((error) =>
    console.warn('[store] message persist failed', error),
  );
}

/** Bulk insert (server history backfill). */
export function persistMessages(messages: ChatMessage[]): void {
  if (messages.length === 0) return;
  void saveMessages(messages).catch((error) =>
    console.warn('[store] messages persist failed', error),
  );
}

/** Drops one message from disk (long-press → 删除). */
export function removePersistedMessage(id: string): void {
  void deleteMessage(id).catch((error) =>
    console.warn('[store] message delete failed', error),
  );
}

/** Reads a thread from disk, oldest-first. */
export async function hydrateThread(threadId: string, limit = 100): Promise<ChatMessage[]> {
  try {
    const rows = await loadMessages({ threadId, limit });
    // A card answered before the app closed is stored as `pending`, because the
    // answer only ever existed as a chat turn. Collapse it on the way out of
    // disk so a cold start cannot resurrect a question nobody is waiting for.
    return collapseOvertakenChoiceCards(rows);
  } catch (error) {
    console.warn('[store] thread hydrate failed', error);
    return [];
  }
}

/**
 * Warms the store from disk before the first network round-trip.
 *
 * Called once at startup: without it the app renders an empty transcript until
 * `/v1/messages` answers, which looks like data loss on a cold start.
 */
export async function hydrateStoreFromDisk(input: {
  threadIds: string[];
  merge: (threadId: string, messages: ChatMessage[]) => void;
}): Promise<{ threads: number; messages: number }> {
  let threads = 0;
  let messages = 0;

  for (const threadId of input.threadIds) {
    const rows = await hydrateThread(threadId);
    if (rows.length === 0) continue;
    input.merge(threadId, rows);
    threads += 1;
    messages += rows.length;
  }

  return { threads, messages };
}
