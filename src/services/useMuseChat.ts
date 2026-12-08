import { useChat } from '@ai-sdk/react';
import { useEffect, useMemo } from 'react';

import { createMuseChatTransport } from '@/src/api/chatTransport';
import { syncLiveDataParts } from '@/src/services/syncLiveDataParts';

/**
 * Chat hook bound to a single thread. The AI SDK keeps a chat instance per
 * `id`, so switching threads never leaks one conversation into another.
 *
 * IMPORTANT: `id` is global to the AI SDK, not scoped per component. Two mounted
 * screens calling this with the same thread id share one chat instance and both
 * drive the same response stream. That surfaces as
 *   "ReadableStream.prototype.pipeThrough cannot be used on a locked
 *    ReadableStream"
 * plus a user bubble that appears twice and a reply that never renders.
 *
 * `/voice` is a full-screen modal layered over the chat screen, so it must pass
 * its own `instanceId` to get a chat instance of its own.
 */
export function useMuseChat(threadId: string = 'main', instanceId?: string) {
  const transport = useMemo(() => createMuseChatTransport(threadId), [threadId]);
  // The primary screen keys off the thread id; secondary surfaces append their
  // own suffix so they never attach to it.
  const chatId = instanceId ? `${threadId}:${instanceId}` : threadId;
  const chat = useChat({ id: chatId, transport });

  // Rich cards arrive as `data-*` parts; mirror them into the persisted store so
  // approvals, artifacts and plans survive re-renders and thread switches.
  useEffect(() => {
    if (chat.messages.length === 0) return;
    syncLiveDataParts(chat.messages, threadId);
  }, [chat.messages, threadId]);

  const isStreaming = chat.status === 'streaming' || chat.status === 'submitted';

  const textOf = useMemo(() => {
    return (parts: Array<{ type: string; text?: string }> | undefined) =>
      (parts ?? [])
        .filter((part) => part.type === 'text' && part.text)
        .map((part) => part.text)
        .join('');
  }, []);

  return { ...chat, isStreaming, textOf };
}
