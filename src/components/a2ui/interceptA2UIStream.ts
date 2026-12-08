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
 * Observes A2UI frames on a side channel without touching the caller's stream.
 *
 * History: this used `tee()` first, then a pass-through `TransformStream`.
 * Both rewrote `response.body`, and the AI SDK caches that Response — on the
 * next read it saw a consumed or locked stream and failed with
 *   "ReadableStream.prototype.pipeThrough cannot be used on a locked
 *    ReadableStream"
 * (or "The response body is empty." when the rebuild lost the body).
 *
 * `Response.clone()` is the only API that leaves the original untouched: the
 * caller gets the exact object the transport produced, and the copy is drained
 * separately for inspection. If cloning fails for any reason we simply skip
 * inspection — A2UI is additive, chat must never break for it.
 */
export function interceptA2UIStream(response: Response, threadId: string): Response {
  if (!response.body || response.body.locked) return response;

  let copy: Response;
  try {
    copy = response.clone();
  } catch (error) {
    console.warn('[a2ui] response.clone() failed; skipping inspection', error);
    return response;
  }

  void inspectStream(copy.body, threadId);
  return response;
}

/**
 * Drains a cloned body and feeds complete SSE lines to the A2UI handler.
 * Runs detached: a malformed side stream must never disturb the chat.
 */
async function inspectStream(
  body: ReadableStream<Uint8Array> | null,
  threadId: string,
): Promise<void> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Handle complete lines, keep the trailing partial line buffered.
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line, threadId);
    }
    if (buffer) handleLine(buffer, threadId);
  } catch {
    // A malformed side stream must never break the visible chat.
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released.
    }
  }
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
