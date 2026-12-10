import { AppState, type AppStateStatus } from 'react-native';

import { apiFetch } from '@/src/api/http';
import {
  extractReasoningMessages,
  extractToolProgressMessages,
} from '@/src/services/syncLiveDataParts';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ChatMessage } from '@/src/types/muse';

/**
 * Re-attaches to a chat turn that kept running while the app was away.
 *
 * ## Why this exists
 *
 * The server no longer aborts generation when the SSE connection dies (see
 * `chatStream.ts`), which means a backgrounded app can miss an entire reply. The
 * `chat_reply_ready` socket event announces that it happened, but a notification
 * is not a transcript: without this module the user taps the banner, lands on a
 * conversation that is missing the newest answer, and has to ask again.
 *
 * `/v1/messages/:id/resume` exposes exactly what was missed — the persisted
 * parts plus any chunks after `afterSeq` — so this rebuilds the message locally
 * instead of re-running the turn.
 */

type ResumeChunk = { type?: string; id?: string; delta?: string; data?: unknown; [key: string]: unknown };

type ResumeResponse = {
  message: {
    id: string;
    threadId: string;
    role: string;
    status: string;
    seq: number;
    parts: unknown[];
  };
  chunks: ResumeChunk[];
  done: boolean;
};

/** Turns a persisted parts array into the text the transcript row renders. */
function textFromParts(parts: unknown[]): string {
  return parts
    .filter((part): part is { type: string; text?: string } => {
      return Boolean(part) && typeof part === 'object';
    })
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('');
}

/**
 * Applies flushed chunks on top of the persisted parts.
 *
 * Chunks exist for the window between "text arrived" and "message finalized":
 * the server writes text deltas to `chat_message_events` every 500ms so a
 * reconnect can replay them. Once the message is `done`, its `parts` are
 * authoritative and the chunks are redundant.
 */
function textFromChunks(chunks: ResumeChunk[]): string {
  return chunks
    .filter((chunk) => chunk.type === 'text-delta')
    .map((chunk) => String(chunk.delta ?? ''))
    .join('');
}

const inFlightResumes = new Map<string, Promise<string | null>>();

/**
 * Fetches and merges one message.
 *
 * Returns the message id when something was applied, null when there was
 * nothing to do (unknown message, or it is already in the store with the same
 * content). Never throws: a failed resume must not be able to break the screen
 * the user just opened.
 */
export async function resumeMessage(messageId: string): Promise<string | null> {
  if (!messageId) return null;
  const inflight = inFlightResumes.get(messageId);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const payload = await apiFetch<ResumeResponse>(
        `/v1/messages/${encodeURIComponent(messageId)}/resume?afterSeq=0`,
        { timeoutMs: 10_000 },
      );
      if (!payload?.message) return null;

      const { message, chunks, done } = payload;
      const createdAt =
        (useMuseStore.getState().messages.find((entry) => entry.id === message.id)?.createdAt as
          | string
          | undefined) ?? new Date().toISOString();

      const combinedParts = [...(message.parts ?? []), ...(!done ? chunks : [])];
      const reasoningMessages = extractReasoningMessages(combinedParts, {
        threadId: message.threadId,
        parentMessageId: message.id,
        createdAt,
        preserveRunning: !done,
      });
      const toolMessages = extractToolProgressMessages(combinedParts, {
        threadId: message.threadId,
        parentMessageId: message.id,
        createdAt,
        preserveRunning: !done,
      });
      const store = useMuseStore.getState();
      for (const reasoningMsg of reasoningMessages) {
        store.addMessage(reasoningMsg);
      }
      for (const toolMsg of toolMessages) {
        store.addMessage(toolMsg);
      }

      const persistedText = textFromParts(message.parts ?? []);
      // Prefer the finalized parts; fall back to replayed chunks while streaming.
      const content = done ? persistedText : persistedText + textFromChunks(chunks);
      if (!content.trim()) {
        return toolMessages.length > 0 || reasoningMessages.length > 0 ? message.id : null;
      }

      const existing = store.messages.find((entry) => entry.id === message.id);
      if (existing && existing.content === content) {
        return toolMessages.length > 0 || reasoningMessages.length > 0 ? message.id : null;
      }

      const next: ChatMessage = {
        id: message.id,
        threadId: message.threadId,
        role: 'agent',
        kind: 'text',
        content,
        createdAt,
      } as ChatMessage;

      store.addMessage(next);
      return message.id;
    } catch (error) {
      console.warn('[resume] message resume failed', error);
      return null;
    } finally {
      inFlightResumes.delete(messageId);
    }
  })();

  inFlightResumes.set(messageId, task);
  return task;
}

/**
 * Resumes any reply that finished while the app was backgrounded.
 *
 * Called when the app returns to the foreground. `messageIds` comes from the
 * events that arrived over the socket while away; an empty list falls back to
 * the newest assistant message of the thread, which covers "the socket died too
 * and we got no event at all".
 */
export async function resumeMissedReplies(
  threadId: string,
  messageIds: string[] = [],
): Promise<number> {
  const ids = [...new Set(messageIds.filter(Boolean))];
  if (ids.length === 0) return 0;

  let applied = 0;
  for (const id of ids) {
    const result = await resumeMessage(id);
    if (result) applied += 1;
  }
  if (applied > 0) {
    console.log(`[resume] re-attached ${applied} message(s) for thread ${threadId}`);
  }
  return applied;
}

// ---------------------------------------------------------------------------
// Missed-reply queue
// ---------------------------------------------------------------------------

/**
 * messageIds announced while the app was not in the foreground.
 *
 * Kept in module scope rather than the store: it is transient plumbing, and
 * persisting it would leave the app trying to resume a turn from three days ago
 * on the next cold start.
 */
const missed = new Map<string, Set<string>>();

let resumeSubscription: { remove: () => void } | null = null;

export function queueMissedReply(threadId: string, messageId: string): void {
  if (!messageId) return;
  const existing = missed.get(threadId) ?? new Set<string>();
  existing.add(messageId);
  missed.set(threadId, existing);
}

/**
 * Starts the foreground listener that drains the queue.
 *
 * Idempotent — the root layout may mount twice in development (Fast Refresh),
 * and registering twice would double every resume request.
 */
export function startResumeOnForeground(): void {
  if (resumeSubscription) return;

  let previous: AppStateStatus = (AppState.currentState ?? 'active') as AppStateStatus;
  resumeSubscription = AppState.addEventListener('change', (next) => {
    const cameToForeground = previous.match(/inactive|background/) && next === 'active';
    previous = next;
    if (!cameToForeground) return;

    // Drain every thread that queued something while we were away.
    for (const [threadId, ids] of missed.entries()) {
      missed.delete(threadId);
      void resumeMissedReplies(threadId, [...ids]).catch((error) =>
        console.warn('[resume] foreground drain failed', error),
      );
    }
  });
}

export function stopResumeOnForeground(): void {
  resumeSubscription?.remove();
  resumeSubscription = null;
  missed.clear();
}
