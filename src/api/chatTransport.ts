import { DefaultChatTransport, type UIMessage } from 'ai';

import { redactPII } from '@/src/ai/local/piiRedaction';
import { ApiError, apiStream, responseApiError } from '@/src/api/http';
import { resolveEffectiveModelPreference } from '@/src/api/models';
import { useMuseStore } from '@/src/store/useMuseStore';
import { diagnostics } from '@/src/services/diagnostics';
import { forgetRunId, rememberRunId } from '@/src/api/runControl';
import { createMockChatResponse, type MockChatBody } from '@/src/api/mockChatStream';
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

      // `init.body` is usually a JSON string, but the AI SDK can hand us a
      // ReadableStream. Parsing that with JSON.parse produced "[object
      // ReadableStream]" and threw before the request was ever sent.
      const rawBody = await readRequestBody(init?.body);
      const effectiveModel = resolveEffectiveModelPreference(useMuseStore.getState(), threadId);
      const requestBody =
        rawBody && typeof rawBody === 'object'
          ? { ...(rawBody as Record<string, unknown>), modelOverride: effectiveModel.preference }
          : rawBody;

      try {
        const response = await apiStream(path || '/v1/chat/stream', {
          method: init?.method ?? 'POST',
          headers: init?.headers,
          body: requestBody,
          signal: init?.signal ?? undefined,
        });
        // Remember the server run so the stop button can abort it too.
        rememberRunId(response.headers.get('X-Muse-Run-Id'));
        if (!response.ok) {
          const preview = await safeTextPreview(response);
          console.warn('[chat] stream failed', response.status, preview);
          diagnostics.error('chat', `流式请求失败 ${response.status}`, { threadId, preview });
          forgetRunId();
          throw await responseApiError(response);
        } else if (!response.body) {
          // The AI SDK throws "The response body is empty." on this, with no
          // hint of which request produced it.
          console.warn('[chat] stream response has no body', response.status);
          diagnostics.warn('chat', '流式响应没有 body', { threadId, status: response.status });
        }
        return interceptA2UIStream(response, threadId);
      } catch (error) {
        console.warn('[chat] transport error', error);
        diagnostics.error('chat', '传输层异常', {
          threadId,
          message: error instanceof Error ? error.message : String(error),
        });
        // An authenticated deployment's rejection must remain visible even in
        // mock mode; a canned response would falsely report a successful send.
        if (!MOCK_FALLBACK || error instanceof ApiError) throw error;
        return createMockChatResponse(requestBody as MockChatBody, threadId);
      }
    },
  });
}

/** Redacts PII from every text part before the request leaves the device. */
function redactChatBody(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const record = body as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };

  if (typeof next.message === 'string') next.message = redactPII(next.message);
  if (Array.isArray(next.messages)) {
    next.messages = next.messages.map((message) => {
      if (!message || typeof message !== 'object') return message;
      const entry = message as Record<string, unknown>;
      if (!Array.isArray(entry.parts)) return message;
      return {
        ...entry,
        parts: entry.parts.map((part) => {
          if (!part || typeof part !== 'object') return part;
          const item = part as Record<string, unknown>;
          return item.type === 'text' && typeof item.text === 'string'
            ? { ...item, text: redactPII(item.text) }
            : part;
        }),
      };
    });
  }
  return next;
}

/** Reads the AI SDK request body into a plain JSON value. */
async function readRequestBody(body: BodyInit | null | undefined): Promise<unknown> {
  if (body == null) return undefined;
  if (typeof body === 'string') {
    try {
      return redactChatBody(JSON.parse(body));
    } catch {
      return undefined;
    }
  }
  // ReadableStream / Blob / FormData: read it out so the same payload can be
  // replayed to the server (and to the mock fallback).
  try {
    if (typeof (body as ReadableStream).getReader === 'function') {
      const text = await new Response(body as ReadableStream).text();
      return redactChatBody(JSON.parse(text));
    }
    if (typeof (body as Blob).text === 'function') {
      return redactChatBody(JSON.parse(await (body as Blob).text()));
    }
  } catch {
    // Fall through: nothing usable.
  }
  return undefined;
}

/** Logs the first chunk of a failed response so the cause is visible. */
async function safeTextPreview(response: Response): Promise<string> {
  try {
    return (await response.clone().text()).slice(0, 200);
  } catch {
    return '(unreadable)';
  }
}

/** Default transport for the main thread; kept for one-off callers. */
export const museChatTransport = createMuseChatTransport('main');
