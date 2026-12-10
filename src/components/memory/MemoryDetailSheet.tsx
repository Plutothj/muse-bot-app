import { BottomSheetBackdrop, BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { memoryApi, type MemoryCategory, type MemoryFact } from '@/src/api/memory';
import { confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import { ImportantDateFields, MemoryChoices, MemorySheetInput } from '@/src/components/memory/ImportantDateFields';
import { FieldLabel, PrimaryButton, SecondaryButton, TextButton, Typography, sheetBackground, useSpecPalette } from '@/src/components/ui/spec';
import { MEMORY_CATEGORIES, importantDateError, memoryCategoryLabel, newImportantDate, readMemoryDate, type MemoryNode } from '@/src/services/memoryGraphModel';

function sourceLabel(fact?: { sourceRef?: string | null }): string {
  if (!fact?.sourceRef) return '历史记忆；未记录具体来源';
  try {
    const source = JSON.parse(fact.sourceRef);
    if (source.calendarId && source.eventId) return '系统日历 · 由你确认后保存';
  } catch { /* Older source references are plain text. */ }
  if (/^(activity[.:]|context:)/i.test(fact.sourceRef)) return '已授权的生活事件 · 模型推断，可随时纠正';
  if (/^(manual|user:memory-console)/i.test(fact.sourceRef)) return '由你手动记录或确认';
  if (fact.sourceRef === 'main' || /^(chat|thread|conversation)/i.test(fact.sourceRef)) return '对话中记住';
  return fact.sourceRef;
}

export function MemoryDetailSheet({ node, onClose, onChanged }: { node: MemoryNode; onClose: () => void; onChanged: () => void }) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const sheet = useRef<BottomSheetModal>(null);
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState(node.category as MemoryCategory);
  const [content, setContent] = useState(node.profile?.content ?? node.fact?.content ?? '');
  const [visibility, setVisibility] = useState<MemoryFact['visibility']>(node.fact?.visibility ?? 'private');
  const [date, setDate] = useState(() => {
    if (node.fact) return readMemoryDate(node.fact) ?? { ...newImportantDate(), title: node.title, calendar: 'unknown' as const, date: node.body.length <= 60 ? node.body : '' };
    return newImportantDate();
  });
  const [newKey] = useState(() => `manual_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
  const isNew = !node.fact && !node.profile;
  const isDate = category === 'important_date';
  const isPlace = !!node.fact?.factKey.startsWith('place:');
  const profileUnchanged = !!node.profile && content.trim() === node.profile.content.trim();
  const conflictContent = node.conflictingFact?.displayContent || node.conflictingFact?.content || node.conflictingProfile?.content;
  const hasConflict = conflictContent !== undefined;

  useEffect(() => { sheet.current?.present(); }, []);

  async function change(remove = false) {
    if (locked.current || !node.editable || isPlace || (!remove && profileUnchanged)) return;
    if (!remove) {
      const problem = isDate ? importantDateError(date) : content.trim() ? null : '请先填写记忆内容';
      if (problem) { setError(problem); return; }
    }
    locked.current = true;
    setPending(true);
    setError(null);
    try {
      if (node.profile) {
        if (remove) await memoryApi.deleteProfile(node.profile.key);
        else await memoryApi.updateProfile(node.profile.key, content.trim());
      } else if (remove && node.fact) {
        await memoryApi.deleteFact(node.fact.id);
      } else {
        const value = isDate ? JSON.stringify({ ...date, title: date.title.trim(), person: date.person.trim(), date: date.date.trim(), timeZone: date.timeZone.trim(), remind: date.calendar === 'gregorian' && date.remind }) : content.trim();
        if (node.fact) await memoryApi.updateFact(node.fact.id, { content: value, category, visibility });
        else await memoryApi.addFact({ factKey: newKey, content: value, category, visibility, sourceRef: 'manual' });
      }
      void Haptics.notificationAsync(remove ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success);
      onChanged();
      sheet.current?.dismiss();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请稍后重试');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return (
    <BottomSheetModal ref={sheet} snapPoints={['90%']} enableDynamicSizing={false} enablePanDownToClose={!pending} enableDismissOnClose keyboardBehavior="interactive" android_keyboardInputMode="adjustResize"
      onDismiss={onClose} backgroundStyle={sheetBackground(palette)} handleIndicatorStyle={{ backgroundColor: palette.borderStrong }}
      backdropComponent={(props) => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior={pending ? 'none' : 'close'} />}>
      <BottomSheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 32, gap: 18 }}>
        <Text accessibilityRole="header" style={[Typography.sectionTitle, { color: palette.textPrimary }]}>{isNew ? isDate ? '记住一个重要日期' : '添加长期记忆' : node.title}</Text>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>{memoryCategoryLabel(category)}{node.fact?.updatedAt ? ` · 更新于 ${new Date(node.fact.updatedAt).toLocaleDateString()}` : ''}</Text>
        {!node.editable ? <Text style={[Typography.bodyChat, { color: palette.textSecondary }]}>这条旧记录与其他画像共用存储位置，暂不能独立修改。可在原始 Markdown 核对。</Text> : null}
        {hasConflict ? <View style={{ gap: 8 }}><Text style={[Typography.caption, { color: palette.statusWarning }]}>这项画像与同名事实内容不同，两条记录都已保留。保存会统一更新这项内容；忘掉时也会一并清除同名画像与事实，请先核对。</Text><Text selectable style={[Typography.bodyChat, { color: palette.textSecondary }]}>另一条内容：{conflictContent}</Text></View> : null}
        {node.fact?.needsConfirmation ? <View style={{ gap: 8 }}><Text style={[Typography.caption, { color: palette.statusWarning }]}>这条旧日期尚未确认。请核对人物、日期和历法后保存，Muse 不会猜测日期。</Text><Text selectable style={[Typography.bodyChat, { color: palette.textSecondary }]}>{node.body}</Text></View> : null}
        {isDate ? <ImportantDateFields value={date} onChange={setDate} disabled={pending || !node.editable} /> : isPlace ? (
          <><Text style={[Typography.bodyChat, { color: palette.textPrimary }]}>{node.body}</Text><SecondaryButton label="前往管理常去地点" onPress={() => { sheet.current?.dismiss(); router.push('/settings/places'); }} /></>
        ) : (
          <>
            {isNew ? <MemoryChoices label="记忆类别" value={category} items={Object.entries(MEMORY_CATEGORIES).filter(([key]) => key !== 'important_date').map(([key, label]) => ({ key: key as MemoryCategory, label }))} disabled={pending} onChange={setCategory} /> : null}
            <View><FieldLabel>{node.profile?.label ?? '记忆内容'}</FieldLabel><MemorySheetInput accessibilityLabel="记忆内容" multiline editable={!pending && node.editable} value={content} onChangeText={setContent} style={{ minHeight: 120, textAlignVertical: 'top' }} placeholder="写下希望 Muse 长期记住的事" /></View>
          </>
        )}
        {!node.profile ? <MemoryChoices label="使用范围" value={visibility} items={[{ key: 'private', label: '仅内部参考' }, { key: 'shareable', label: '允许对外引用' }]} disabled={pending || !node.editable || isPlace} onChange={setVisibility} /> : null}
        <View style={{ gap: 4 }}>
          <FieldLabel>来源</FieldLabel>
          <Text selectable style={[Typography.caption, { color: palette.textSecondary }]}>{node.profile ? sourceLabel(node.profile) : isNew ? '由你手动添加' : sourceLabel(node.fact)}</Text>
          {node.fact ? <Text style={[Typography.caption, { color: palette.textSecondary }]}>{node.fact.needsConfirmation ? '日期与历法待你确认' : `记忆可信度 ${Math.round(node.fact.confidence * 100)}% · 可由你确认与纠正`}</Text> : null}
        </View>
        {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[Typography.caption, { color: palette.statusDanger }]}>{error}</Text> : null}
        {node.editable && !isPlace ? <PrimaryButton testID="memory-detail-save" label={pending ? '保存中…' : isNew ? '保存到长期记忆' : hasConflict && !node.profile ? '确认这条内容并保存' : '保存修改'} disabled={pending || profileUnchanged} onPress={() => void change()} /> : null}
        {!isNew && node.editable && !isPlace ? <TextButton label={hasConflict ? '忘掉这项画像及同名事实' : '忘掉这条记忆'} tone="danger" disabled={pending} onPress={() => void confirmDialog({ title: hasConflict ? '一并忘掉画像和同名事实？' : '忘掉这条记忆？', message: hasConflict ? '两条不同内容都会被忘掉，Muse 会停止使用这一项记忆。' : '删除后 Muse 会停止使用这条记忆。', confirmLabel: '忘掉', destructive: true }).then((confirmed) => { if (confirmed) void change(true); })} /> : null}
        <TextButton label="关闭" tone="muted" disabled={pending} onPress={() => sheet.current?.dismiss()} />
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
