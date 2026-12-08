import { DefaultChatTransport, type UIMessage } from 'ai';

import { apiStream } from '@/src/api/http';
import { forgetRunId, rememberRunId } from '@/src/api/runControl';
import { createMockChatResponse } from '@/src/api/mockChatStream';
import { interceptA2UIStream } from '@/src/components/a2ui/interceptA2UIStream';

/**
 * AI SDK transport backed by expo/fetch.
 * `expo/fetch` supports streaming ReadableStream on native, whereas
 * XHR-based clients (axios) stall on SSE.
 *
 * Each thread creates its own transport so the cloud agent receives the right
 * `threadId`, and A2UI frames are stripped into the surface store on the side.
 *
 * With `EXPO_PUBLIC_MOCK_CHAT=on` (opt-in, for design work without a server) a
 * failed request degrades to a local mock stream. Otherwise transport failures
 * propagate so a broken backend is visible rather than silently faked.
 */
// Opt-in only: with a live backend a failed request must be visible, not
// masked by a canned local reply.
const MOCK_FALLBACK = process.env.EXPO_PUBLIC_MOCK_CHAT === 'on';

export function createMuseChatTransport(threadId: string) {
  return new DefaultChatTransport<UIMessage>({
    api: '/v1/chat/stream',
    body: { threadId, resourceId: 'owner' },
    fetch: async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;

      try {
        const response = await apiStream(path || '/v1/chat/stream', {
          method: init?.method ?? 'POST',
          headers: init?.headers as Record<string, string> | undefined,
          body,
          signal: init?.signal ?? undefined,
        });
        // Remember the server run so the stop button can abort it too.
        rememberRunId(response.headers.get('X-Muse-Run-Id'));
        if (!response.ok) forgetRunId();
        return interceptA2UIStream(response, threadId);
      } catch (error) {
        if (!MOCK_FALLBACK) throw error;
        return createMockChatResponse(body, threadId);
      }
    },
  });
}

/** Default transport for the main thread; kept for one-off callers. */
export const museChatTransport = createMuseChatTransport('main');
