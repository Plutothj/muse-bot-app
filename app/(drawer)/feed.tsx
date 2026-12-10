import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StatusBar, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MarkdownBody } from '@/src/components/chat/MarkdownBody';
import {
  PrimaryButton,
  Segmented,
  SpecPage,
  SurfaceBlock,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { apiFetch } from '@/src/api/http';
import { useFeedQuery } from '@/src/api/queries';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { useContextStore } from '@/src/store/useContextStore';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useFlatPalette } from '@/src/theme/flat';
import { Typography } from '@/src/theme/tokens';
import type { FeedEdition } from '@/src/types/muse';

/**
 * 今日简报 — the prototype's feed: one segmented filter, hairline-separated
 * briefings, a single action per row, and the day's proactive quota in one
 * quiet surface block.
 */

type FeedTab = 'all' | 'trip' | 'remind';

const TABS: ReadonlyArray<{ key: FeedTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'trip', label: '出行' },
  { key: 'remind', label: '提醒' },
];

/**
 * Editions do not carry a category, so the tab classifies on the copy it does
 * carry. Anything travel-shaped is 出行; everything else is a 提醒. The filter
 * is derived, not stored, so it can never contradict the edition.
 */
function categoryOf(edition: FeedEdition): Exclude<FeedTab, 'all'> {
  const text = `${restorePII(edition.title)} ${edition.summaryBullets.join(' ')}`;
  return /航班|机场|高铁|出行|路况|行程|差旅|酒店|登机/.test(text) ? 'trip' : 'remind';
}

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function todayLabel(): string {
  const now = new Date();
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 ${week}`;
}

/** Briefing copy arrives as Markdown; the feed reads as plain prose. */
function plainText(value: string): string {
  return value
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function FeedScreen() {
  const palette = useSpecPalette();
  const flatPalette = useFlatPalette();
  const insets = useSafeAreaInsets();
  const modalTopInset =
    Platform.OS === 'android' ? Math.max(insets.top, StatusBar.currentHeight ?? 24) : insets.top;
  const modalBottomInset = Math.max(insets.bottom, 16);
  const feed = useMuseStore((s) => s.feed);
  const { error, isLoading, refetch } = useFeedQuery();
  const markFeedRead = useMuseStore((s) => s.markFeedRead);
  const markAllFeedRead = useMuseStore((s) => s.markAllFeedRead);
  const requestComposerDraft = useMuseStore((s) => s.requestComposerDraft);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const city = useContextStore((s) => s.snapshot.location?.city);
  const decisions = useContextStore((s) => s.decisions);
  const [tab, setTab] = useState<FeedTab>('all');
  const [selectedEdition, setSelectedEdition] = useState<FeedEdition | null>(null);
  const focusedRef = useRef(false);

  const ackUnread = useCallback((items: FeedEdition[]) => {
    const unread = items.filter((item) => !item.isRead);
    if (unread.length === 0) return;
    markAllFeedRead();
    for (const item of unread) {
      void apiFetch(`/v1/feed/${item.id}`, { method: 'PATCH', body: { isRead: true } }).catch(
        () => undefined,
      );
    }
  }, [markAllFeedRead]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      ackUnread(useMuseStore.getState().feed);
      void refetch();
      return () => {
        focusedRef.current = false;
      };
    }, [ackUnread, refetch]),
  );

  useEffect(() => {
    if (focusedRef.current) {
      ackUnread(feed);
    }
  }, [ackUnread, feed]);

  const deliveredToday = decisions.filter((decision) => !decision.suppressed && decision.tier > 0).length;
  const visible = feed.filter((edition) => tab === 'all' || categoryOf(edition) === tab);

  function openChatWith(edition: FeedEdition) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!edition.isRead) {
      markFeedRead(edition.id);
      void apiFetch(`/v1/feed/${edition.id}`, { method: 'PATCH', body: { isRead: true } }).catch(
        () => undefined,
      );
    }
    const title = restorePII(edition.title);
    const fullBullets = edition.summaryBullets.map((b) => restorePII(plainText(b))).filter(Boolean);
    const preview = fullBullets.join(' ').slice(0, 120);
    requestComposerDraft({
      threadId: 'main',
      text: `关于「${title}」，我想进一步了解：`,
      quote: {
        messageId: `feed:${edition.id}`,
        role: 'agent',
        kind: 'briefing',
        title,
        previewText: preview || '今日简报',
        fullContext: [title, ...fullBullets].join('\n'),
      },
    });
    setActiveThread('main');
    setSelectedEdition(null);
    router.navigate('/' as never);
  }

  return (
    <SpecPage
      title="今日简报"
      subtitle={`${todayLabel()}${city ? ` · ${city}` : ''}`}
      contentContainerStyle={{ gap: 18 }}>
      <Segmented items={TABS} value={tab} onChange={setTab} />

      {error ? (
        <View style={{ gap: 6 }}>
          <Text style={[Typography.caption, { color: palette.statusWarning }]}>简报刷新失败：{error.message}</Text>
          <TextButton label="重试" onPress={() => { void refetch(); }} />
        </View>
      ) : null}

      {isLoading && feed.length === 0 ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>正在读取简报…</Text>
      ) : visible.length === 0 && !error ? (
        <View style={{ paddingVertical: 56, alignItems: 'center', gap: 6 }}>
          <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>还没有简报</Text>
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            Muse 会在有值得你知道的变化时写入这里
          </Text>
        </View>
      ) : (
        <View>
          {visible.map((edition, index) => (
            <Pressable
              key={edition.id}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setSelectedEdition(edition);
              }}
              style={({ pressed }) => ({
                paddingVertical: 14,
                borderBottomWidth: index === visible.length - 1 ? 0 : hairline,
                borderBottomColor: palette.borderSubtle,
                opacity: pressed ? 0.72 : 1,
              })}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text style={[Typography.sectionTitle, { flex: 1, color: palette.textPrimary }]}>
                  {restorePII(edition.title)}
                </Text>
                <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                  {timeLabel(edition.createdAt)}
                </Text>
              </View>
              <Text
                numberOfLines={3}
                style={[
                  Typography.bodyChat,
                  { color: palette.textSecondary, marginTop: 6, marginBottom: 10 },
                ]}>
                {restorePII(edition.summaryBullets.map(plainText).join(' '))}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                <TextButton
                  label="查看详情"
                  tone="muted"
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setSelectedEdition(edition);
                  }}
                />
                <TextButton label="追问 Muse" onPress={() => openChatWith(edition)} />
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
              主动提醒配额
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 1 }]}>
              今日已触达 {deliveredToday} 次
            </Text>
          </View>
          <TextButton label="调整" onPress={() => router.push('/settings/proactivity' as never)} />
        </View>
      </SurfaceBlock>

      <Modal
        visible={Boolean(selectedEdition)}
        animationType="slide"
        presentationStyle="pageSheet"
        statusBarTranslucent
        onRequestClose={() => setSelectedEdition(null)}>
        {selectedEdition ? (
          <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 20,
                paddingTop: modalTopInset + 14,
                paddingBottom: 14,
                borderBottomWidth: hairline,
                borderBottomColor: palette.borderSubtle,
              }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textTertiary }}>
                  {selectedEdition.editionLabel || '今日简报'} · {timeLabel(selectedEdition.createdAt)}
                </Text>
                <Text style={{ fontSize: 18, fontWeight: '700', color: palette.textPrimary, marginTop: 3 }}>
                  {restorePII(selectedEdition.title)}
                </Text>
              </View>
              <TextButton label="关闭" tone="muted" onPress={() => setSelectedEdition(null)} />
            </View>

            <ScrollView
              contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 18, gap: 14 }}>
              {selectedEdition.summaryBullets.map((bullet, idx) => (
                <View
                  key={`${selectedEdition.id}-b-${idx}`}
                  style={{
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                    borderRadius: 14,
                    backgroundColor: palette.bgSurface,
                    borderWidth: hairline,
                    borderColor: palette.borderSubtle,
                  }}>
                  <MarkdownBody text={restorePII(bullet)} palette={flatPalette} />
                </View>
              ))}
            </ScrollView>

            <View
              style={{
                paddingHorizontal: 20,
                paddingTop: 12,
                paddingBottom: modalBottomInset + 12,
                borderTopWidth: hairline,
                borderTopColor: palette.borderSubtle,
                backgroundColor: palette.bgCanvas,
              }}>
              <PrimaryButton label="追问 Muse" onPress={() => openChatWith(selectedEdition)} />
            </View>
          </View>
        ) : null}
      </Modal>
    </SpecPage>
  );
}
