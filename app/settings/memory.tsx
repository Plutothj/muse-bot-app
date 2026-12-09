import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import {
  ListRow,
  PrimaryButton,
  SecondaryButton,
  Segmented,
  SpecPage,
  SurfaceBlock,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { Typography } from '@/src/theme/tokens';

/**
 * 长期记忆 — facts grouped by category, one 忘掉 action per row, and a single
 * destructive reset at the bottom. Raw Markdown and import stay available as a
 * low-chrome advanced block so power users do not lose them.
 */

type MemoryFact = {
  id: string;
  category: string;
  factKey: string;
  content: string;
  confidence: number;
  visibility: 'private' | 'shareable';
  status: string;
  updatedAt: string;
};

type MemoryFile = { name: string; content: string; updatedAt?: string };

const CATEGORY_LABELS: Record<string, string> = {
  identity: '身份与常住地',
  preference: '生活偏好',
  relationship: '重要关系',
  habit: '作息习惯',
  project: '当前项目',
};

const CATEGORY_ORDER = ['identity', 'preference', 'relationship', 'habit', 'project'];

function useFacts() {
  return useQuery({
    queryKey: ['memory-facts'],
    queryFn: async () => {
      const payload = await apiFetch<{ items?: MemoryFact[] }>('/v1/memory/facts');
      return payload.items ?? [];
    },
    retry: 1,
  });
}

function useMemoryFiles() {
  return useQuery({
    queryKey: ['memory-files'],
    queryFn: async () => {
      const payload = await apiFetch<{ files?: MemoryFile[] }>('/v1/memory/files');
      return payload.files ?? [];
    },
    retry: 1,
  });
}

export default function MemoryScreen() {
  const palette = useSpecPalette();
  const client = useQueryClient();
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [fileIndex, setFileIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);

  const facts = useFacts();
  const files = useMemoryFiles();
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['memory-facts'] });
    void client.invalidateQueries({ queryKey: ['memory-files'] });
  };

  const saveFact = useMutation({
    mutationFn: (input: { id: string; content: string }) =>
      apiFetch(`/v1/memory/facts/${input.id}`, { method: 'PATCH', body: { content: input.content } }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditing(null);
      invalidate();
    },
  });

  const removeFact = useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/memory/facts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      invalidate();
    },
  });

  const saveFile = useMutation({
    mutationFn: (input: { name: string; content: string }) =>
      apiFetch(`/v1/memory/files/${input.name}`, { method: 'PUT', body: { content: input.content } }),
    onSuccess: () => {
      setDraft(null);
      invalidate();
    },
  });

  const reset = useMutation({
    mutationFn: () => apiFetch('/v1/memory/reset', { method: 'POST' }),
    onSuccess: () => {
      Alert.alert('已重置', '全部长期记忆已清空。');
      invalidate();
    },
  });

  const importMemory = useMutation({
    mutationFn: async (file: { uri: string; name: string; mimeType?: string }) => {
      const base64 = await new FileSystem.File(file.uri).base64();
      return apiFetch<{ written?: number; skipped?: string[]; files?: Array<{ name: string; chars: number }> }>(
        '/v1/memory/import',
        { method: 'POST', body: { base64, filename: file.name }, timeoutMs: 60_000 },
      );
    },
    onSuccess: (result) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      invalidate();
      Alert.alert(
        '导入完成',
        `新增/更新 ${result.written ?? 0} 条记忆。` +
          (result.skipped?.length ? `\n跳过：${result.skipped.join('、')}` : ''),
      );
    },
    onError: (error) => {
      Alert.alert('导入失败', error instanceof Error ? error.message : '请检查文件格式');
    },
  });

  async function pickImportFile() {
    try {
      const DocumentPicker = await import('expo-document-picker');
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/zip', 'text/markdown', 'text/plain', 'application/json'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      importMemory.mutate({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType });
    } catch (error) {
      Alert.alert('无法选择文件', error instanceof Error ? error.message : '请稍后再试');
    }
  }

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    items: (facts.data ?? []).filter((fact) => fact.category === category),
  })).filter((group) => group.items.length > 0);

  const activeFile = files.data?.[fileIndex];
  const fileContent = draft ?? activeFile?.content ?? '';

  return (
    <SpecPage header={{ left: 'back', title: '长期记忆' }}>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
        只记录你亲口确认过的偏好，不保存密码、验证码与银行卡信息。
      </Text>

      {rawMode ? (
        <>
          <Segmented
            items={(files.data ?? []).map((file, index) => ({ key: String(index), label: file.name }))}
            value={String(fileIndex)}
            onChange={(key) => {
              setFileIndex(Number(key));
              setDraft(null);
            }}
          />
          <SurfaceBlock style={{ padding: 12 }}>
            <TextInput
              multiline
              value={fileContent}
              onChangeText={setDraft}
              placeholder="加载中…"
              placeholderTextColor={palette.textTertiary}
              style={{
                minHeight: 260,
                fontFamily: 'monospace',
                fontSize: 12,
                lineHeight: 18,
                color: palette.textPrimary,
                textAlignVertical: 'top',
              }}
            />
          </SurfaceBlock>
          <PrimaryButton
            label="保存 Markdown"
            disabled={draft === null || saveFile.isPending}
            onPress={() => {
              if (!activeFile || draft === null) return;
              saveFile.mutate({ name: activeFile.name, content: draft });
            }}
          />
        </>
      ) : facts.isLoading ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>加载中…</Text>
      ) : grouped.length === 0 ? (
        <View style={{ paddingVertical: 40, gap: 4 }}>
          <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>还没有沉淀任何长期记忆</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            多和 Muse 聊你的偏好、习惯与长期项目，它会在后台慢慢记住。
          </Text>
        </View>
      ) : (
        grouped.map((group) => (
          <View key={group.category}>
            <Text
              style={{
                fontSize: 13,
                fontWeight: '600',
                color: palette.textSecondary,
                marginBottom: 2,
              }}>
              {group.label}
            </Text>
            {group.items.map((fact, index) => {
              const isEditing = editing?.id === fact.id;
              return (
                <View
                  key={fact.id}
                  style={{
                    paddingVertical: 12,
                    borderBottomWidth: index === group.items.length - 1 ? 0 : hairline,
                    borderBottomColor: palette.borderSubtle,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[Typography.caption, { color: palette.textSecondary }]}>{fact.factKey}</Text>
                      {isEditing ? (
                        <TextInput
                          value={editing.content}
                          onChangeText={(content) => setEditing({ id: fact.id, content })}
                          multiline
                          autoFocus
                          style={[
                            Typography.rowTitle,
                            {
                              color: palette.textPrimary,
                              borderBottomWidth: hairline,
                              borderBottomColor: palette.accentPrimary,
                              paddingVertical: 2,
                              marginTop: 2,
                            },
                          ]}
                        />
                      ) : (
                        <Text
                          onPress={() => setEditing({ id: fact.id, content: fact.content })}
                          style={[Typography.rowTitle, { color: palette.textPrimary, marginTop: 1 }]}>
                          {fact.content}
                        </Text>
                      )}
                    </View>
                    {isEditing ? (
                      <TextButton
                        label={saveFact.isPending ? '保存中…' : '保存'}
                        onPress={() => saveFact.mutate(editing)}
                      />
                    ) : (
                      <TextButton label="忘掉" tone="danger" onPress={() => removeFact.mutate(fact.id)} />
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ))
      )}

      <SecondaryButton
        label="清空全部长期记忆"
        labelStyle={{ color: palette.statusDanger }}
        onPress={() =>
          Alert.alert('清空全部长期记忆？', '已保存的常住城市、作息与沟通偏好会立即抹除，且无法恢复。', [
            { text: '取消', style: 'cancel' },
            { text: '确认清空', style: 'destructive', onPress: () => reset.mutate() },
          ])
        }
      />

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 2 }}>
        <TextButton label={importMemory.isPending ? '导入中…' : '导入其他 AI 的记忆'} tone="muted" onPress={() => void pickImportFile()} />
        <TextButton
          label={rawMode ? '返回记忆列表' : '原始 Markdown'}
          tone="muted"
          onPress={() => {
            setRawMode((value) => !value);
            setDraft(null);
          }}
        />
      </View>
    </SpecPage>
  );
}
