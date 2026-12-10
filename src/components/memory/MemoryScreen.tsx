import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View, useWindowDimensions } from 'react-native';

import { ApiError } from '@/src/api/http';
import { memoryApi } from '@/src/api/memory';
import { alertDialog, confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import { CalendarImportSheet } from '@/src/components/memory/CalendarImportSheet';
import { MemoryArchiveTools } from '@/src/components/memory/MemoryArchiveTools';
import { MemoryContextPanel } from '@/src/components/memory/MemoryContextPanel';
import { MemoryDetailSheet } from '@/src/components/memory/MemoryDetailSheet';
import { MemoryChoices } from '@/src/components/memory/ImportantDateFields';
import { MemoryWordCloud } from '@/src/components/memory/MemoryWordCloud';
import { MEMORY_CLOUD_PAGE_SIZE } from '@/src/services/memoryWordCloud';
import { MemoryProfilePanel } from '@/src/components/memory/MemoryProfilePanel';
import { MemorySourcesPanel } from '@/src/components/memory/MemorySourcesPanel';
import { FieldInput, SecondaryButton, SectionHeading, SpecPage, TextButton, Typography, hairline, useSpecPalette } from '@/src/components/ui/spec';
import { syncGeofencesFromLearnedPlaces } from '@/src/services/context/Geofencing';
import { MEMORY_CATEGORIES, buildMemoryNodes, filterMemoryNodes, importantDateGroup, memoryCategoryLabel, memoryFactLabel, readMemoryDate, type MemoryNode } from '@/src/services/memoryGraphModel';
import type { CalendarMemoryDraft } from '@/src/services/memoryCalendarImport';
import { formatMemoryContent, presentProfile } from '@/src/services/memoryPresentation';

const LIST_PAGE_SIZE = 25;

export default function MemoryScreen() {
  const palette = useSpecPalette();
  const client = useQueryClient();
  const { fontScale } = useWindowDimensions();
  const profile = useQuery({ queryKey: ['memory-profile'], queryFn: memoryApi.profile, retry: 1 });
  const facts = useQuery({ queryKey: ['memory-facts'], queryFn: memoryApi.facts, retry: 1 });
  const episodes = useQuery({ queryKey: ['memory-episodes'], queryFn: memoryApi.episodes, retry: 1 });
  const [mode, setMode] = useState<'cloud' | 'list'>('cloud');
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<MemoryNode | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [focused, setFocused] = useState(true);

  const invalidate = useCallback(() => {
    for (const key of ['memory-profile', 'memory-facts', 'memory-episodes', 'memory-files', 'places']) void client.invalidateQueries({ queryKey: [key] });
    void syncGeofencesFromLearnedPlaces().catch(() => undefined);
  }, [client]);
  useFocusEffect(useCallback(() => { setFocused(true); invalidate(); return () => { setFocused(false); setInteracting(false); }; }, [invalidate]));
  useEffect(() => {
    let alive = true;
    void Promise.all([AccessibilityInfo.isScreenReaderEnabled(), AccessibilityInfo.isReduceMotionEnabled()]).then(([reader, reduced]) => { if (alive && (reader || reduced || fontScale > 1.3)) setMode('list'); }).catch(() => undefined);
    const reader = AccessibilityInfo.addEventListener('screenReaderChanged', (enabled) => { if (enabled) { setMode('list'); setPage(0); } });
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => { if (enabled) { setMode('list'); setPage(0); } });
    return () => { alive = false; reader.remove(); motion.remove(); };
  }, [fontScale]);

  const nodes = useMemo(() => buildMemoryNodes((facts.data ?? []).map((fact) => ({ ...fact, displayContent: formatMemoryContent(fact.content, memoryFactLabel(fact), fact.displayContent, fact.factKey) })), presentProfile(profile.data).filled), [facts.data, profile.data]);
  const filtered = useMemo(() => filterMemoryNodes(nodes, query, category), [nodes, query, category]);
  const pageSize = mode === 'cloud' ? MEMORY_CLOUD_PAGE_SIZE : LIST_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const activePage = Math.min(page, pageCount - 1);
  const offset = activePage * pageSize;
  const pageNodes = filtered.slice(offset, offset + pageSize);
  const groupName = (node: MemoryNode) => node.category === 'important_date' ? importantDateGroup(node.fact ? readMemoryDate(node.fact) : null) : memoryCategoryLabel(node.category);
  const groups = [...new Set(pageNodes.map(groupName))];
  const failure = profile.error ?? facts.error;

  const removeEpisode = useMutation({ mutationFn: memoryApi.deleteEpisode, onSuccess: () => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); invalidate(); }, onError: (error) => void alertDialog({ title: '忘掉失败', message: error instanceof Error ? error.message : '请重试' }) });

  async function importDates(items: CalendarMemoryDraft[]) {
    let saved = 0;
    try {
      for (const item of items) {
        const { key, sourceRef, ...date } = item;
        await memoryApi.addFact({ factKey: key, category: 'important_date', content: JSON.stringify(date), visibility: 'private', sourceRef });
        saved++;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      const message = error instanceof ApiError && error.status === 409 ? '日期已被修改或忘掉，请在记忆列表核对后再导入，已有修改受到保护。' : error instanceof Error ? error.message : '请稍后重试';
      throw new Error(`${saved ? `已保存 ${saved} 条；` : ''}${message}未保存的条目可稍后重试。`);
    } finally { invalidate(); }
  }

  const select = (node: MemoryNode) => { setInteracting(false); setSelected(node); };
  const add = (important: boolean) => select({ id: important ? 'new:date' : 'new:fact', category: important ? 'important_date' : 'preference', title: '', body: '', editable: true });

  return (
    <SpecPage header={{ left: 'back', title: '记忆星球' }} scrollProps={{ scrollEnabled: !interacting }}>
      {!rawMode ? (
        <>
          {mode === 'cloud' && focused && filtered.length > 0 && !profile.isLoading && !facts.isLoading ? (
            <MemoryWordCloud nodes={filtered} offset={offset} onSelect={select} onInteractionChange={setInteracting} paused={selected !== null || calendarOpen} />
          ) : null}
          <FieldInput testID="memory-search" accessibilityLabel="搜索全部长期记忆" placeholder="搜索人物、日期、偏好或记忆内容" value={query} onChangeText={(text) => { setQuery(text); setPage(0); }} returnKeyType="search" />
          <MemoryChoices label="浏览类别" value={category} items={[{ key: 'all', label: '全部' }, ...Object.entries(MEMORY_CATEGORIES).filter(([key]) => nodes.some((node) => node.category === key)).map(([key, label]) => ({ key, label }))]} onChange={(value) => { setCategory(value); setPage(0); }} />
          {failure ? <View style={{ gap: 10 }}><Text accessibilityRole="alert" style={[Typography.caption, { color: palette.statusDanger }]}>{failure.message}</Text><TextButton label="重试同步记忆" onPress={invalidate} /></View> : null}
          {profile.isLoading || facts.isLoading ? <Text style={[Typography.caption, { color: palette.textSecondary }]}>正在读取你的云端记忆…</Text> : filtered.length === 0 ? <Text style={[Typography.bodyChat, { color: palette.textSecondary, paddingVertical: 16 }]}>{query || category !== 'all' ? '没有找到匹配的记忆。试试其他人物或关键词。' : '还没有长期记忆。可以在对话里慢慢告诉 Muse，也可以在这里添加第一条。'}</Text> : mode === 'cloud' ? null : (
            <View style={{ gap: 16 }}>
              {groups.map((group) => <View key={group} style={{ gap: 4 }}><SectionHeading>{group}</SectionHeading>{pageNodes.filter((node) => groupName(node) === group).map((node) => (
                <Pressable key={node.id} testID={`memory-node-${node.id}`} accessibilityRole="button" accessibilityLabel={`${node.title}，${node.body}`} onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); select(node); }} style={{ paddingVertical: 14, minHeight: 56, gap: 5, borderBottomWidth: hairline, borderBottomColor: palette.borderSubtle }}>
                  <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>{node.title}</Text>
                  <Text numberOfLines={3} style={[Typography.bodyChat, { color: palette.textSecondary }]}>{node.body}</Text>
                  {node.fact?.needsConfirmation ? <Text style={[Typography.caption, { color: palette.statusWarning }]}>日期待确认</Text> : node.fact?.category === 'important_date' ? <Text style={[Typography.caption, { color: palette.textSecondary }]}>{readMemoryDate(node.fact)?.calendar !== 'gregorian' ? '仅保存与展示 · 不转换历法' : readMemoryDate(node.fact)?.remind ? '允许 Muse 判断是否主动关心' : '主动关心已关闭'}</Text> : null}
                  {node.fact?.visibility === 'private' ? <Text style={[Typography.caption, { color: palette.textTertiary }]}>仅内部参考</Text> : null}
                </Pressable>
              ))}</View>)}
            </View>
          )}
          {pageCount > 1 ? <View style={{ gap: 8 }}><Text style={[Typography.caption, { color: palette.textSecondary }]}>第 {activePage + 1} / {pageCount} {mode === 'cloud' ? '组' : '页'} · 匹配 {filtered.length} 条</Text><View style={{ flexDirection: 'row', gap: 10 }}><SecondaryButton label="上一组" disabled={activePage === 0} onPress={() => setPage(activePage - 1)} style={{ flex: 1 }} /><SecondaryButton label="下一组" disabled={activePage === pageCount - 1} onPress={() => setPage(activePage + 1)} style={{ flex: 1 }} /></View></View> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}><SecondaryButton label="添加记忆" onPress={() => add(false)} style={{ flexGrow: 1 }} /><SecondaryButton label="添加重要日期" onPress={() => add(true)} style={{ flexGrow: 1 }} /><SecondaryButton label="从日历发现重要日期" onPress={() => setCalendarOpen(true)} style={{ flexGrow: 1 }} /></View>
          <MemoryProfilePanel profile={profile.data} onSelect={select} onOpenArchive={() => setRawMode(true)} />
          <MemoryContextPanel />
          <MemorySourcesPanel />
          {episodes.data?.length ? <View style={{ gap: 10 }}><SectionHeading>近期情景 · 近 30 天</SectionHeading>{episodes.data.map((episode) => <View key={episode.id} style={{ paddingVertical: 10, gap: 6, borderBottomWidth: hairline, borderBottomColor: palette.borderSubtle }}><Text style={[Typography.caption, { color: palette.textSecondary }]}>{new Date(episode.occurredAt).toLocaleDateString()}</Text><Text style={[Typography.bodyChat, { color: palette.textPrimary }]}>{episode.summary}</Text><TextButton label="忘掉这段情景" tone="muted" disabled={removeEpisode.isPending} onPress={() => void confirmDialog({ title: '忘掉这段情景？', message: 'Muse 将不再使用这条情景记忆。', confirmLabel: '忘掉', destructive: true }).then((confirmed) => { if (confirmed) removeEpisode.mutate(episode.id); })} /></View>)}</View> : null}
          {episodes.error ? <Text style={[Typography.caption, { color: palette.statusWarning }]}>近期情景读取失败，可重试同步记忆。</Text> : null}
        </>
      ) : null}
      <MemoryArchiveTools rawMode={rawMode} onToggleRaw={() => setRawMode((value) => !value)} onChanged={invalidate} />
      {selected ? <MemoryDetailSheet key={selected.id} node={selected} onClose={() => setSelected(null)} onChanged={invalidate} /> : null}
      <CalendarImportSheet visible={calendarOpen} onClose={() => setCalendarOpen(false)} onImport={importDates} />
    </SpecPage>
  );
}
