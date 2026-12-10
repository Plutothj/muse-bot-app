import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  generateContextualPrompts,
  generateFollowUpReplies,
  type ComposerSuggestionItem,
  type ComposerSuggestionMode,
} from '@/src/ai/local/composerSuggestionsEngine';
import { useContextStore } from '@/src/store/useContextStore';
import { useMuseStore } from '@/src/store/useMuseStore';

type UseComposerSuggestionsArgs = {
  threadId: string;
  inputValue: string;
  isAgentStreaming: boolean;
  isDictating?: boolean;
  clipboardHint?: string | null;
};

export function useComposerSuggestions({
  threadId,
  inputValue,
  isAgentStreaming,
  isDictating = false,
  clipboardHint,
}: UseComposerSuggestionsArgs) {
  const messages = useMuseStore((s) => s.messages);
  const snapshot = useContextStore((s) => s.snapshot);

  const [items, setItems] = useState<ComposerSuggestionItem[]>([]);
  const [mode, setMode] = useState<ComposerSuggestionMode>('contextual');
  const [loading, setLoading] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  // Monotonic token so any P2 suggestion run yields immediately when user types or sends.
  const requestSeqRef = useRef(0);

  const threadMessages = useMemo(
    () => messages.filter((m) => (m.threadId ?? 'main') === threadId),
    [messages, threadId],
  );

  const lastMessage = threadMessages[threadMessages.length - 1];
  const prevUserMessage = useMemo(() => {
    for (let i = threadMessages.length - 2; i >= 0; i -= 1) {
      if (threadMessages[i]?.role === 'user') return threadMessages[i];
    }
    return undefined;
  }, [threadMessages]);

  const isSuppressed =
    inputValue.trim().length > 0 || isAgentStreaming || isDictating;

  const targetMode: ComposerSuggestionMode =
    threadMessages.length > 0 && lastMessage?.role === 'agent'
      ? 'follow_up'
      : 'contextual';

  const contextKey =
    targetMode === 'follow_up'
      ? `follow_up:${threadId}:${lastMessage?.id ?? 'none'}`
      : `contextual:${threadId}:${new Date().getHours()}:${clipboardHint ?? ''}:${snapshot.calendarHint?.nextEventTitle ?? ''}:${Math.floor((snapshot.motion?.sedentaryMinutes ?? 0) / 30)}`;

  useEffect(() => {
    // Yield immediately whenever the user starts typing, dictating, or cloud is streaming.
    if (isSuppressed) {
      requestSeqRef.current += 1;
      setLoading(false);
      return;
    }

    if (dismissedKey === contextKey) {
      return;
    }

    const seq = ++requestSeqRef.current;
    let cancelled = false;

    const timer = setTimeout(() => {
      setLoading(true);
      setMode(targetMode);

      const task =
        targetMode === 'follow_up' && lastMessage?.content
          ? generateFollowUpReplies({
              lastUserText: prevUserMessage?.content,
              lastAgentText: lastMessage.content,
            })
          : generateContextualPrompts({
              hourOfDay: new Date().getHours(),
              lastNightSleepHours: snapshot.health?.lastNightSleepHours,
              sedentaryMinutes: snapshot.motion?.sedentaryMinutes,
              todaySteps: snapshot.motion?.todaySteps ?? snapshot.health?.stepsToday,
              nextEventTitle: snapshot.calendarHint?.nextEventTitle,
              nextEventStartAt: snapshot.calendarHint?.nextEventStartAt,
              isInMeetingNow: snapshot.calendarHint?.isInMeetingNow,
              placeTag: snapshot.location?.placeTag,
              clipboardHint,
            });

      void task
        .then((res) => {
          if (cancelled || requestSeqRef.current !== seq) return;
          setItems(res.items);
        })
        .finally(() => {
          if (!cancelled && requestSeqRef.current === seq) {
            setLoading(false);
          }
        });
    }, targetMode === 'follow_up' ? 180 : 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isSuppressed,
    dismissedKey,
    contextKey,
    targetMode,
    lastMessage?.id,
    lastMessage?.content,
    prevUserMessage?.content,
    snapshot.health?.lastNightSleepHours,
    snapshot.health?.stepsToday,
    snapshot.motion?.sedentaryMinutes,
    snapshot.motion?.todaySteps,
    snapshot.calendarHint?.nextEventTitle,
    snapshot.calendarHint?.nextEventStartAt,
    snapshot.calendarHint?.isInMeetingNow,
    snapshot.location?.placeTag,
    clipboardHint,
  ]);

  const dismiss = useCallback(() => {
    requestSeqRef.current += 1;
    setDismissedKey(contextKey);
    setItems([]);
  }, [contextKey]);

  const visible = !isSuppressed && dismissedKey !== contextKey && items.length > 0;

  return {
    items: visible ? items : [],
    mode,
    loading: !isSuppressed && loading,
    dismiss,
  };
}