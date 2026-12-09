import { AppState, type AppStateStatus } from 'react-native';

import type { ChatMessage } from '@/src/types/muse';
import { dedupeLegacyMessageMirrors, finalizeInterruptedToolSteps } from '@/src/db/messages';
import { listOutbox, markOutboxFailure, removeOutbox } from '@/src/db/outbox';
import { pruneDeadContextEvents } from '@/src/db/contextQueue';
import { hydrateStoreFromDisk } from '@/src/services/messagePersistence';
import { useMuseStore } from '@/src/store/useMuseStore';

/**
 * Local-first startup.
 *
 * Runs once from the root layout:
 *   1. hydrate chat threads from SQLite so the transcript is not blank while the
 *      network round-trip is in flight;
 *   2. replay any messages queued while offline;
 *   3. keep replaying on every return to the foreground.
 */
export function startLocalFirst(): () => void {
  const merge = (threadId: string, messages: ChatMessage[]) => {
    useMuseStore.getState().mergeMessages(threadId, messages);
  };

  // 1. Repair the pre-fix id split once, then warm from disk. The cleanup has
  //    to finish before hydration so the store never loads the redundant copy.
  void (async () => {
    // A persisted running tool step means the last process died mid-call; it can
    // never settle, so repair it before anything hydrates and draws a spinner.
    try {
      const finalized = await finalizeInterruptedToolSteps();
      if (finalized > 0) console.log(`[localFirst] settled ${finalized} interrupted tool step(s)`);
    } catch (error) {
      console.warn('[localFirst] interrupted tool-step repair failed', error);
    }

    try {
      const removed = await dedupeLegacyMessageMirrors();
      if (removed > 0) {
        console.log(`[localFirst] removed ${removed} legacy duplicate message(s)`);
      }
    } catch (error) {
      console.warn('[localFirst] legacy duplicate cleanup failed', error);
    }

    try {
      const { messages } = await hydrateStoreFromDisk({ threadIds: ['main'], merge });
      if (messages > 0) console.log(`[localFirst] hydrated ${messages} message(s) from SQLite`);
    } catch (error) {
      console.warn('[localFirst] hydrate failed', error);
    }
  })();

  // Drop events that exhausted their retries so the queue cannot grow forever.
  void pruneDeadContextEvents().catch(() => undefined);

  // 2 + 3. Replay the outbox now and whenever the app comes back.
  const replay = () => {
    void replayOutbox();
  };
  replay();

  const onAppState = (next: AppStateStatus) => {
    if (next === 'active') replay();
  };
  const subscription = AppState.addEventListener('change', onAppState);

  return () => subscription.remove();
}

/**
 * Sends queued messages in order.
 *
 * A queue that is replayed out of order scrambles the conversation, so this
 * stops at the first failure and leaves the rest for the next attempt.
 */
export async function replayOutbox(): Promise<{ sent: number; failed: boolean }> {
  const items = await listOutbox();
  if (items.length === 0) return { sent: 0, failed: false };

  let sent = 0;
  for (const item of items) {
    try {
      // Reuse the same transport the composer uses so ordering, auth and the
      // thread id all behave identically.
      const { createMuseChatTransport } = await import('@/src/api/chatTransport');
      const transport = createMuseChatTransport(item.threadId);
      const response = await transport.sendMessages({
        trigger: 'submit-message',
        chatId: item.threadId,
        messageId: item.clientMessageId,
        messages: [
          {
            id: item.clientMessageId,
            role: 'user',
            parts: [{ type: 'text', text: item.text }],
          },
        ],
        abortSignal: undefined,
      } as never);

      // We only need the request to be accepted; the reply arrives through the
      // normal chat hook on the next open of that thread, so cancel the stream.
      await response?.cancel().catch(() => undefined);
      await removeOutbox(item.id);
      sent += 1;
    } catch (error) {
      await markOutboxFailure(item.id, error instanceof Error ? error.message : 'send failed');
      return { sent, failed: true };
    }
  }

  if (sent > 0) console.log(`[localFirst] replayed ${sent} queued message(s)`);
  return { sent, failed: false };
}
