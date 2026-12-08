import { useChat } from '@ai-sdk/react';
import { useMemo } from 'react';

import { createMuseChatTransport } from '@/src/api/chatTransport';

/**
 * Chat hook bound to a single thread. The AI SDK keeps a chat instance per
 * `id`, so switching threads never leaks one conversation into another.
 */
export function useMuseChat(threadId: string = 'main') {
  const transport = useMemo(() => createMuseChatTransport(threadId), [threadId]);
  const chat = useChat({ id: threadId, transport });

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
