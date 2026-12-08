import { DefaultChatTransport, type UIMessage } from 'ai';

import { apiStream } from '@/src/api/http';

/**
 * AI SDK transport backed by expo/fetch.
 * `expo/fetch` supports streaming ReadableStream on native, whereas
 * XHR-based clients (axios) stall on SSE.
 */
export const museChatTransport = new DefaultChatTransport<UIMessage>({
  api: '/v1/chat/stream',
  body: { threadId: 'main', resourceId: 'owner' },
  fetch: async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    return apiStream(path || '/v1/chat/stream', {
      method: init?.method ?? 'POST',
      headers: init?.headers as Record<string, string> | undefined,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      signal: init?.signal ?? undefined,
    });
  },
});
