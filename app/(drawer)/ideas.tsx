import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import {
  FieldInput,
  PrimaryButton,
  SpecPage,
  TextButton,
  UndoBar,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { indexCapturedIdea } from '@/src/services/context/ideaCapture';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Typography } from '@/src/theme/tokens';
import type { IdeaCard } from '@/src/types/muse';

/**
 * 灵感收集 — one-line capture at the top, hairline list below.
 *
 * Archiving is reversible for a few seconds through the bottom receipt bar, so
 * the action carries no confirmation dialog.
 */

function timeLabel(idea: IdeaCard): string {
  if (idea.createdAt) {
    const date = new Date(idea.createdAt);
    if (!Number.isNaN(date.getTime())) {
      const today = new Date().toDateString() === date.toDateString();
      if (today) {
        return `今天 ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
      }
      return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
    }
  }
  return idea.contextHint;
}

export default function IdeasScreen() {
  const palette = useSpecPalette();
  const ideas = useMuseStore((s) => s.ideas);
  const dismissIdea = useMuseStore((s) => s.dismissIdea);
  const addIdea = useMuseStore((s) => s.addIdea);
  const requestSend = useMuseStore((s) => s.requestSend);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const markSpaceSeen = useMuseStore((s) => s.markSpaceSeen);

  const focusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      markSpaceSeen('ideas', useMuseStore.getState().ideas.map((item) => item.id));
      return () => {
        focusedRef.current = false;
      };
    }, [markSpaceSeen]),
  );

  useEffect(() => {
    if (focusedRef.current) {
      markSpaceSeen('ideas', ideas.map((item) => item.id));
    }
  }, [ideas, markSpaceSeen]);

  const [draft, setDraft] = useState('');
  const [undoIdea, setUndoIdea] = useState<IdeaCard | null>(null);

  useEffect(() => {
    if (!undoIdea) return;
    const timer = setTimeout(() => setUndoIdea(null), 4500);
    return () => clearTimeout(timer);
  }, [undoIdea]);

  function capture() {
    const text = draft.trim();
    if (!text) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const idea: IdeaCard = {
      id: `idea-${Date.now()}`,
      title: text,
      description: '',
      category: 'productivity',
      contextHint: '手动记录',
      promptToRun: text,
      createdAt: new Date().toISOString(),
    };
    addIdea(idea);
    // Local index + weave run in the background; capture stays instant.
    indexCapturedIdea(idea);
    setDraft('');
  }

  function archive(idea: IdeaCard) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    dismissIdea(idea.id);
    setUndoIdea(idea);
  }

  function runIdea(idea: IdeaCard) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    dismissIdea(idea.id);
    // The chat screen owns the real transport; writing a local bubble here would
    // look sent but never reach the model.
    requestSend({ threadId: 'main', text: idea.promptToRun });
    setActiveThread('main');
    router.navigate('/' as never);
  }

  return (
    <Body>
      <SpecPage title="灵感收集" subtitle="随时记下零散念头，需要时一键交给 Muse 深化">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FieldInput
              value={draft}
              onChangeText={setDraft}
              placeholder="记下一条新灵感..."
              returnKeyType="done"
              onSubmitEditing={capture}
            />
          </View>
          <PrimaryButton label="记录" onPress={capture} disabled={!draft.trim()} />
        </View>

        {ideas.length === 0 ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>暂时没有新想法</Text>
            <Text style={[Typography.caption, { color: palette.textTertiary }]}>
              Muse 会在有值得做的事时提醒你
            </Text>
          </View>
        ) : (
          <View>
            {ideas.map((idea, index) => (
              <View
                key={idea.id}
                style={{
                  paddingVertical: 14,
                  borderBottomWidth: index === ideas.length - 1 ? 0 : hairline,
                  borderBottomColor: palette.borderSubtle,
                }}>
                <Text style={[Typography.bodyChat, { color: palette.textPrimary }]}>{restorePII(idea.title)}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 12 }}>
                  <Text style={[Typography.caption, { color: palette.textTertiary, flex: 1 }]} numberOfLines={1}>
                    {timeLabel(idea)}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                    <TextButton label="交给 Muse 展开" onPress={() => runIdea(idea)} />
                    <TextButton label="归档" tone="muted" onPress={() => archive(idea)} />
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}
      </SpecPage>

      <UndoBar
        visible={Boolean(undoIdea)}
        text={`已归档「${restorePII(undoIdea?.title ?? '')}」`}
        onUndo={() => {
          if (undoIdea) addIdea(undoIdea);
          setUndoIdea(null);
        }}
      />
    </Body>
  );
}

/** The undo bar is absolutely positioned; it needs a relative full-height parent. */
function Body({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1 }}>{children}</View>;
}
