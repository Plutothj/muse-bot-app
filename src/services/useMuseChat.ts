import { useChat } from '@ai-sdk/react';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { createMuseChatTransport } from '@/src/api/chatTransport';
import {
  beginLocalAgentRun,
  EMOTION_CUES,
  endLocalAgentRun,
  extractEmotionTag,
  refreshAgentStatus,
} from '@/src/services/agentStatus';
import { syncLiveDataParts } from '@/src/services/syncLiveDataParts';
import { finishPhoneUseSessionIfActive } from '@/src/services/context/DeviceToolDispatcher';
import { useMuseStore } from '@/src/store/useMuseStore';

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
  // The server paces text at ~30-60 deltas/s. Rendering each one re-renders the
  // whole transcript row (and LegendList around it); 32ms keeps the typewriter
  // smooth at ~30fps without dropping characters.
  const chat = useChat({ id: chatId, transport, throttle: 32 });

  // The settle effect runs when `isStreaming` flips false and needs the final
  // assistant text, but subscribing to `chat.messages` would re-run it on every
  // token while the stream is live.
  const messagesRef = useRef(chat.messages);
  messagesRef.current = chat.messages;

  // Rich cards arrive as `data-*` parts; mirror them into the persisted store so
  // approvals, artifacts and plans survive re-renders and thread switches.
  useEffect(() => {
    if (chat.messages.length === 0) return;
    syncLiveDataParts(chat.messages, threadId);
  }, [chat.messages, threadId]);

  const isStreaming = chat.status === 'streaming' || chat.status === 'submitted';

  /**
   * Header status is written locally first. Waiting up to 5s for the status
   * poll made "思考中" never show up for normal-length replies.
   */
  const localRunRef = useRef(false);
  /**
   * Set by `stop()` so the settle effect does not celebrate a cancelled turn
   * with 33 任务完成 right after showing 41 停止终止.
   */
  const abortedRef = useRef(false);

  useEffect(() => {
    if (!isStreaming) return;
    if (!localRunRef.current) {
      localRunRef.current = true;
      beginLocalAgentRun();
    }
    // 31 接收任务: a one-shot nod when the turn is submitted, so the orb reacts
    // to the user's tap before any token arrives.
    if (chat.status === 'submitted') {
      abortedRef.current = false;
      useMuseStore.getState().pulseEmotion(EMOTION_CUES.taskAccepted, 900);
    }
    useMuseStore.setState((state) => {
      // A pending approval card owns the more specific label.
      if (state.status.state === 'waiting_approval') return state;
      return {
        status: {
          ...state.status,
          state: chat.status === 'submitted' ? 'thinking' : 'working',
          statusText: chat.status === 'submitted' ? '思考中…' : '正在回复…',
        },
      };
    });
  }, [isStreaming, chat.status]);

  useEffect(() => {
    if (isStreaming || !localRunRef.current) return;
    localRunRef.current = false;
    endLocalAgentRun();
    // The turn is over: nothing is executing any more, so the header must stop
    // showing a tool-specific face.
    useMuseStore.setState({ activeTool: null });

    const failed = Boolean(chat.error);
    const aborted = abortedRef.current;
    abortedRef.current = false;
    // A reply may carry a lightweight `[emotion:xx]` hint. It is more specific
    // than the generic completion face, so it wins when present.
    const lastAssistant = [...messagesRef.current]
      .reverse()
      .find((message) => message.role === 'assistant');
    const parts = (lastAssistant?.parts ?? []) as Array<{ type: string; text?: string }>;
    const finalText = parts
      .filter((part) => part.type === 'text' && part.text)
      .map((part) => part.text)
      .join('');
    const tag = extractEmotionTag(finalText).emotionId;

    const cue = aborted
      ? EMOTION_CUES.taskStopped
      : failed
        ? EMOTION_CUES.taskFailed
        : (tag ?? EMOTION_CUES.taskDone);
    void finishPhoneUseSessionIfActive(!aborted);
    useMuseStore
      .getState()
      .pulseEmotion(cue, aborted ? 1800 : failed ? 3000 : 2200);
    // The server's own snapshot is authoritative again; pull it now instead of
    // waiting for the next poll tick.
    void refreshAgentStatus();
  }, [isStreaming, chat.error]);

  /**
   * Stop button. The AI SDK's own `stop()` leaves the turn looking like a
   * normal completion (the orb would celebrate a cancelled task), so the
   * abort flag is recorded and the settle effect shows 41 停止终止.
   */
  const stop = useCallback(() => {
    abortedRef.current = true;
    useMuseStore.setState({ activeTool: null });
    void finishPhoneUseSessionIfActive(false);
    chat.stop();
  }, [chat]);

  useEffect(
    () => () => {
      if (localRunRef.current) {
        localRunRef.current = false;
        endLocalAgentRun();
      }
    },
    [],
  );

  const textOf = useMemo(() => {
    return (parts: Array<{ type: string; text?: string }> | undefined) =>
      (parts ?? [])
        .filter((part) => part.type === 'text' && part.text)
        .map((part) => part.text)
        .join('');
  }, []);

  return { ...chat, stop, isStreaming, textOf };
}
