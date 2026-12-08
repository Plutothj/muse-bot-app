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
 */
export function interceptA2UIStream(response: Response, threadId: string): Response {
  if (!response.body) return response;

  const [forCaller, forInspector] = response.body.tee();
  void inspectStream(forInspector, threadId);

  return new Response(forCaller, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function inspectStream(body: ReadableStream<Uint8Array>, threadId: string): Promise<void> {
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
      for (const line of lines) {
        handleLine(line, threadId);
      }
    }
    if (buffer) handleLine(buffer, threadId);
  } catch {
    // A malformed side stream must never break the visible chat.
  } finally {
    reader.releaseLock();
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
