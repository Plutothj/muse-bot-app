/**
 * A2UI stream interceptor.
 *
 * The cloud agent sends A2UI v1.0 frames on the same SSE channel as chat text.
 * Those frames are not part of the AI SDK's message protocol, so we tee the
 * response body: the original stream flows to the AI SDK untouched, while a
 * copy is scanned for A2UI envelopes here.
 *
 * Frames arrive either as:
 *   data: {"createSurface": {...}}          (raw A2UI message)
 *   data: {"type":"a2ui","message":{...}}   (wrapped)
 * Anything that doesn't parse as an A2UI message is ignored.
 */

import { useA2UIStore } from '@/src/components/a2ui/useA2UIStore';
import type { A2UIMessage } from '@/src/components/a2ui/types';
import { useMuseStore } from '@/src/store/useMuseStore';

const KNOWN_A2UI_KEYS = [
  'createSurface',
  'updateComponents',
  'updateDataModel',
  'deleteSurface',
] as const;

function asA2UIMessage(value: unknown): A2UIMessage | null {
  if (!value || typeof value !== 'object') return null;

  // Wrapped form: { type: 'a2ui', message: {...} }
  const record = value as Record<string, unknown>;
  if (record.message && typeof record.message === 'object') {
    const inner = asA2UIMessage(record.message);
    if (inner) return inner;
  }

  for (const key of KNOWN_A2UI_KEYS) {
    if (key in record) return record as unknown as A2UIMessage;
  }
  return null;
}

/** Applies one A2UI message and keeps the chat history in sync. */
function applyA2UI(message: A2UIMessage, threadId: string): void {
  const store = useA2UIStore.getState();
  store.applyMessage(message);

  if ('createSurface' in message) {
    const { surfaceId } = message.createSurface;
    const alreadyLinked = useMuseStore
      .getState()
      .messages.some((item) => item.a2uiSurfaceId === surfaceId);
    if (alreadyLinked) return;

    useMuseStore.getState().addMessage({
      id: `a2ui-${surfaceId}`,
      threadId,
      role: 'agent',
      kind: 'a2ui_surface',
      a2uiSurfaceId: surfaceId,
      createdAt: new Date().toISOString(),
    });
  }

  if ('deleteSurface' in message) {
    const { surfaceId } = message.deleteSurface;
    useMuseStore.setState((state) => ({
      messages: state.messages.filter((item) => item.a2uiSurfaceId !== surfaceId),
    }));
  }
}

/**
 * Wraps a fetch Response so A2UI frames are consumed on the side while the
 * caller still reads the identical body.
 *
 * Uses a TransformStream tap rather than `tee()`. With `tee()`, cancelling one
 * branch cancels both, so the AI SDK's own teardown locked the stream it was
 * about to read and threw "ReadableStream.prototype.pipeThrough cannot be used
 * on a locked ReadableStream". A pass-through transform forwards every chunk to
 * the caller and hands a copy to the inspector without ever locking.
 *
 * Returns the original response untouched when it cannot be tapped, because the
 * AI SDK turns a body-less response into "The response body is empty." with no
 * hint of the cause.
 */
export function interceptA2UIStream(response: Response, threadId: string): Response {
  if (!response.body || response.body.locked) return response;

  const inspector = createStreamInspector(threadId);

  let tapped: ReadableStream<Uint8Array>;
  try {
    tapped = response.body.pipeThrough(inspector.transform);
  } catch {
    return response;
  }

  try {
    // Strip framing headers: the body is re-emitted as a stream, so a stale
    // `content-length` / `content-encoding` / `transfer-encoding` would describe
    // the original byte count and make the new Response unusable.
    const headers = new Headers(response.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    headers.delete('transfer-encoding');

    const wrapped = new Response(tapped, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    return wrapped.body ? wrapped : response;
  } catch {
    return response;
  }
}

/**
 * A pass-through stream that copies each chunk to a line-oriented parser.
 * Chunks are never consumed away from the caller: `controller.enqueue` forwards
 * them verbatim.
 */
function createStreamInspector(threadId: string) {
  const decoder = new TextDecoder();
  let buffer = '';

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      try {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) handleLine(line, threadId);
      } catch {
        // Inspection must never disturb the payload.
      }
    },
    flush() {
      try {
        if (buffer) handleLine(buffer, threadId);
      } catch {
        // ignore
      }
    },
  });

  return { transform };
}

function handleLine(rawLine: string, threadId: string): void {
  const line = rawLine.trim();
  if (!line.startsWith('data:')) return;

  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return;
  }

  const message = asA2UIMessage(parsed);
  if (message) applyA2UI(message, threadId);
}
