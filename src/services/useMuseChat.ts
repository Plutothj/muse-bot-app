import { useChat } from '@ai-sdk/react';
import { useMemo } from 'react';

import { museChatTransport } from '@/src/api/chatTransport';

export function useMuseChat() {
  const chat = useChat({ transport: museChatTransport });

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
