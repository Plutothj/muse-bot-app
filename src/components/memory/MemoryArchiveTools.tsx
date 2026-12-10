import { useMutation, useQuery } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { memoryApi } from '@/src/api/memory';
import { alertDialog, confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import { FieldInput, PrimaryButton, SecondaryButton, SectionHeading, TextButton, Typography, useSpecPalette } from '@/src/components/ui/spec';

export function MemoryArchiveTools({ rawMode, onToggleRaw, onChanged }: { rawMode: boolean; onToggleRaw: () => void; onChanged: () => void }) {
  const palette = useSpecPalette();
  const [fileIndex, setFileIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const files = useQuery({ queryKey: ['memory-files'], queryFn: memoryApi.files, enabled: rawMode, retry: 1 });
  const activeFile = files.data?.[fileIndex] ?? files.data?.[0];
  const showError = (title: string, failure: unknown) =>
    void alertDialog({ title, message: failure instanceof Error ? failure.message : '请稍后重试' });
  const save = useMutation({
    mutationFn: () => memoryApi.saveFile(activeFile!.name, draft!),
    onSuccess: () => { setDraft(null); onChanged(); void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); },
    onError: (failure) => showError('保存失败', failure),
  });
  const reset = useMutation({
    mutationFn: memoryApi.reset,
    onSuccess: () => { setDraft(null); onChanged(); void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); void alertDialog({ title: '已清空长期记忆', message: '个人画像、长期记忆和情景记忆已清空。' }); },
    onError: (failure) => showError('清空失败', failure),
  });
  const importMemory = useMutation({
    mutationFn: async (file: { uri: string; name: string }) => apiFetch<{ written?: number; skipped?: string[] }>('/v1/memory/import', {
      method: 'POST', body: { base64: await new FileSystem.File(file.uri).base64(), filename: file.name }, timeoutMs: 60_000,
    }),
    onSuccess: (result) => {
      onChanged();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void alertDialog({ title: '导入完成', message: `新增或更新 ${result.written ?? 0} 条记忆。${result.skipped?.length ? `\n跳过：${result.skipped.join('、')}` : ''}` });
    },
    onError: (failure) => showError('导入失败', failure),
  });
  async function pickFile() {
    if (importMemory.isPending) return;
    try {
      const { getDocumentAsync } = await import('expo-document-picker');
      const result = await getDocumentAsync({ type: ['application/zip', 'text/markdown', 'text/plain', 'application/json'], copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets?.[0]) importMemory.mutate(result.assets[0]);
    } catch (failure) { showError('无法选择文件', failure); }
  }
  return (
    <View style={{ gap: 14 }}>
      <SectionHeading>{rawMode ? '原始 Markdown' : '记忆文件与管理'}</SectionHeading>
      {rawMode ? (
        <>
          {files.isLoading ? <Text style={[Typography.caption, { color: palette.textSecondary }]}>正在读取记忆文件…</Text> : files.error ? <><Text accessibilityRole="alert" style={[Typography.caption, { color: palette.statusDanger }]}>{files.error.message}</Text><TextButton label="重试读取" onPress={() => void files.refetch()} /></> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{files.data?.map((file, index) => <TextButton key={file.name} label={file.name} tone={activeFile?.name === file.name ? 'accent' : 'muted'} onPress={() => { setFileIndex(index); setDraft(null); }} />)}</View>
          {activeFile ? <><FieldInput multiline accessibilityLabel={`编辑 ${activeFile.name}`} value={draft ?? activeFile.content} onChangeText={setDraft} editable={!save.isPending} style={{ minHeight: 300, textAlignVertical: 'top', fontFamily: 'monospace' }} /><PrimaryButton label={save.isPending ? '保存中…' : '保存 Markdown'} disabled={draft === null || save.isPending} onPress={() => save.mutate()} /></> : !files.isLoading && !files.error ? <Text style={[Typography.caption, { color: palette.textSecondary }]}>目前没有可编辑的镜像文件。</Text> : null}
        </>
      ) : null}
      <TextButton label={rawMode ? '返回记忆星球' : '查看原始 Markdown'} tone="muted" onPress={() => { setDraft(null); onToggleRaw(); }} disabled={save.isPending} />
      <TextButton label={importMemory.isPending ? '导入中…' : '导入其他 AI 的记忆文件'} tone="muted" disabled={importMemory.isPending} onPress={() => void pickFile()} />
      <SecondaryButton label={reset.isPending ? '清空中…' : '清空全部长期记忆'} disabled={reset.isPending} labelStyle={{ color: palette.statusDanger }} onPress={() => void confirmDialog({ title: '清空全部长期记忆？', message: '个人画像、偏好、重要日期与情景记忆会被删除，且无法恢复。', confirmLabel: '确认清空', destructive: true }).then((confirmed) => { if (confirmed) reset.mutate(); })} />
    </View>
  );
}
