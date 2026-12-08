import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { Brain, Download, Shield, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { apiFetch } from '@/src/api/http';

/**
 * Transparent memory center.
 *
 * Two modes on purpose: normal users scan/edit cards, power users rewrite the
 * raw Markdown. Both write through the same backend so the model sees one
 * consistent picture, and a manual edit always outranks a model inference.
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
  const client = useQueryClient();
  const [rawMode, setRawMode] = useState(false);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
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
      apiFetch(`/v1/memory/facts/${input.id}`, {
        method: 'PATCH',
        body: { content: input.content },
      }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditing(null);
      invalidate();
    },
  });

  /**
   * Import from another assistant.
   *
   * Picks any file (zip or Markdown), base64-encodes it and lets the server do
   * the parsing + extraction. The response reports how many facts were written
   * and which entries were skipped, so the user is never told "done" when the
   * archive was actually unreadable.
   */
  const importMemory = useMutation({
    mutationFn: async (file: { uri: string; name: string; mimeType?: string }) => {
      // `base64()` is an instance method on File (see expo-file-system types).
      const base64 = await new FileSystem.File(file.uri).base64();
      return apiFetch<{
        written?: number;
        skipped?: string[];
        files?: Array<{ name: string; chars: number }>;
      }>('/v1/memory/import', {
        method: 'POST',
        body: { base64, filename: file.name },
        timeoutMs: 60_000,
      });
    },
    onSuccess: (result) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      invalidate();
      const files = result.files?.length ?? 0;
      Alert.alert(
        '导入完成',
        `解析 ${files} 个文件，新增/更新 ${result.written ?? 0} 条记忆。` +
          (result.skipped?.length ? `\n跳过：${result.skipped.join('、')}` : ''),
      );
    },
    onError: (error) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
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

  const removeFact = useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/memory/facts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      invalidate();
    },
  });

  const saveFile = useMutation({
    mutationFn: (input: { name: string; content: string }) =>
      apiFetch(`/v1/memory/files/${input.name}`, {
        method: 'PUT',
        body: { content: input.content },
      }),
    onSuccess: () => {
      setDraft(null);
      invalidate();
    },
  });

  const reset = useMutation({
    mutationFn: () => apiFetch('/v1/memory/reset', { method: 'POST' }),
    onSuccess: () => {
      Alert.alert('已重置', '全部 L1/L2 记忆已清空。');
      invalidate();
    },
  });

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    items: (facts.data ?? []).filter((fact) => fact.category === category),
  })).filter((group) => group.items.length > 0);

  const activeFile = files.data?.[fileIndex];
  const fileContent = draft ?? activeFile?.content ?? '';

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Brain size={16} className="text-primary" />
          <Text className="text-sm text-muted-foreground">Muse 记住的关于你的事实</Text>
        </View>
        <View className="flex-row items-center gap-2">
          <Text className="text-sm text-muted-foreground">原始 Markdown</Text>
          <Switch
            checked={rawMode}
            onCheckedChange={(next) => {
              setRawMode(next);
              setDraft(null);
            }}
          />
        </View>
      </View>

      {rawMode ? (
        <>
          <View className="flex-row gap-2">
            {(files.data ?? []).map((file, index) => {
              const active = index === fileIndex;
              return (
                <Pressable
                  key={file.name}
                  onPress={() => {
                    setFileIndex(index);
                    setDraft(null);
                  }}
                  className={`rounded-full border px-3 py-1.5 ${
                    active ? 'border-primary bg-secondary' : 'border-border'
                  }`}>
                  <Text className={`text-xs ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                    {file.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle>{activeFile?.name ?? 'MEMORY.md'}</CardTitle>
            </CardHeader>
            <CardContent className="gap-3">
              <TextInput
                multiline
                value={fileContent}
                onChangeText={setDraft}
                placeholder="加载中…"
                className="min-h-64 font-mono text-xs leading-5 text-foreground"
              />
              <Button
                disabled={draft === null || saveFile.isPending}
                onPress={() => {
                  if (!activeFile || draft === null) return;
                  saveFile.mutate({ name: activeFile.name, content: draft });
                }}>
                <Text>保存 Markdown</Text>
              </Button>
            </CardContent>
          </Card>
        </>
      ) : facts.isLoading ? (
        <Text className="text-sm text-muted-foreground">加载中…</Text>
      ) : grouped.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="gap-2 pt-0">
            <Text className="text-sm text-foreground">还没有沉淀任何长期记忆。</Text>
            <Text className="text-xs text-muted-foreground">
              多和 Muse 聊你的偏好、习惯与长期项目，它会在后台慢慢记住。
            </Text>
          </CardContent>
        </Card>
      ) : (
        grouped.map((group) => (
          <View key={group.category} className="gap-2">
            <Text className="text-xs font-semibold text-muted-foreground">{group.label}</Text>
            {group.items.map((fact) => {
              const isEditing = editing?.id === fact.id;
              return (
                <Card key={fact.id} className="border-border bg-card">
                  <CardContent className="gap-2 pt-3">
                    <View className="flex-row items-center gap-2">
                      <Badge variant="secondary">
                        <Text>{fact.factKey}</Text>
                      </Badge>
                      {fact.visibility === 'private' ? (
                        <View className="flex-row items-center gap-1">
                          <Shield size={11} className="text-muted-foreground" />
                          <Text className="text-xs text-muted-foreground">私密</Text>
                        </View>
                      ) : null}
                      <Text className="text-xs text-muted-foreground">
                        {fact.confidence >= 0.85 ? '已确认' : '待确认'}
                      </Text>
                    </View>

                    {isEditing ? (
                      <>
                        <TextInput
                          value={editing.content}
                          onChangeText={(content) => setEditing({ id: fact.id, content })}
                          multiline
                          className="text-sm text-foreground"
                        />
                        <View className="flex-row gap-2">
                          <Button
                            size="sm"
                            disabled={saveFact.isPending}
                            onPress={() => saveFact.mutate(editing)}>
                            <Text>保存</Text>
                          </Button>
                          <Button size="sm" variant="outline" onPress={() => setEditing(null)}>
                            <Text>取消</Text>
                          </Button>
                        </View>
                      </>
                    ) : (
                      <Pressable onPress={() => setEditing({ id: fact.id, content: fact.content })}>
                        <Text className="text-sm text-foreground">{fact.content}</Text>
                      </Pressable>
                    )}
                  </CardContent>
                  <View className="absolute right-2 top-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onPress={() =>
                        Alert.alert('删除这条记忆？', fact.content, [
                          { text: '取消', style: 'cancel' },
                          {
                            text: '删除',
                            style: 'destructive',
                            onPress: () => removeFact.mutate(fact.id),
                          },
                        ])
                      }>
                      <Trash2 size={15} className="text-destructive" />
                    </Button>
                  </View>
                </Card>
              );
            })}
          </View>
        ))
      )}

      <Button
        variant="outline"
        disabled={importMemory.isPending}
        onPress={pickImportFile}>
        <Download size={15} className="text-foreground" />
        <Text>{importMemory.isPending ? '导入中…' : '导入其他 AI 的记忆'}</Text>
      </Button>

      <Button
        variant="destructive"
        disabled={reset.isPending}
        onPress={() =>
          Alert.alert('清空全部记忆？', 'L1 与 L2 记忆都会被删除，且无法恢复。', [
            { text: '取消', style: 'cancel' },
            { text: '确认清空', style: 'destructive', onPress: () => reset.mutate() },
          ])
        }>
        <Text>重置全部记忆</Text>
      </Button>
    </ScrollView>
  );
}
