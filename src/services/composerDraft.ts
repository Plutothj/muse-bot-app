import { createMMKV } from 'react-native-mmkv';

/**
 * Per-thread composer drafts.
 *
 * Kept in MMKV rather than SQLite: a draft is a single short string that must be
 * readable synchronously on mount, and it is worthless to the cloud — no reason
 * to pay for a table, a query and a write queue.
 */
const mmkv = createMMKV();

const keyFor = (threadId: string) => `composer-draft:${threadId}`;

const MAX_DRAFT_LENGTH = 8000;

export function loadDraft(threadId: string): string {
  try {
    return mmkv.getString(keyFor(threadId)) ?? '';
  } catch {
    return '';
  }
}

export function saveDraft(threadId: string, text: string): void {
  try {
    if (!text.trim()) {
      mmkv.remove(keyFor(threadId));
      return;
    }
    mmkv.set(keyFor(threadId), text.slice(0, MAX_DRAFT_LENGTH));
  } catch {
    // A failed draft write must never interrupt typing.
  }
}

export function clearDraft(threadId: string): void {
  try {
    mmkv.remove(keyFor(threadId));
  } catch {
    // Ignore.
  }
}
