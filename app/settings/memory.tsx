import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { Lock, Plus, Sparkles, UserRound } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import {
  PrimaryButton,
  ProgressBar,
  SecondaryButton,
  Segmented,
  SpecPage,
  SurfaceBlock,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { Typography } from '@/src/theme/tokens';
import { syncGeofencesFromLearnedPlaces } from '@/src/services/context/Geofencing';
import {
  formatMemoryContent,
  presentProfile,
  type ProfileResponse,
} from '@/src/services/memoryPresentation';

/**
 * 长期记忆 — processed, human-readable memory center.
 *
 * Unifies all three layers of Muse's memory into one clear view:
 *   1. 个人画像 (Mastra WorkingMemory + profile facts, with completeness & quick edit)
 *   2. 偏好与长期约定 (humanized Chinese labels, cleaned prose, status & date)
 *   3. 近期情景记忆 (dated episodes Muse remembered from conversations)
 *
 * Raw Markdown mirrors & archive import stay cleanly tucked at the bottom.
 */

type MemoryFact = {
  id: string;
  category: string;
  factKey: string;
  label?: string;
  displayContent?: string;
  content: string;
  confidence: number;
  visibility: 'private' | 'shareable';
  status: string;
  updatedAt: string;
};

type MemoryEpisode = {
  id: string;
  summary: string;
  category: string;
  importance: number;
  occurredAt: string;
};

type MemoryFile = { name: string; content: string; updatedAt?: string };

const CATEGORY_LABELS: Record<string, string> = {
  identity: '身份与常住地',
  preference: '生活偏好',
  relationship: '重要关系',
  habit: '作息习惯',
  project: '当前项目',
  other: '其他记忆',
};

const CATEGORY_ORDER = ['identity', 'preference', 'relationship', 'habit', 'project'] as const;

const EPISODE_CATEGORY_LABELS: Record<string, string> = {
  task: '任务进展',
  event: '重要事件',
  health: '健康记录',
  finance: '财务消费',
  chat_summary: '对话要点',
};

const FACT_KEY_LABELS: Record<string, string> = {
  display_name: '称呼',
  name: '称呼',
  nickname: '昵称',
  gender: '性别',
  age: '年龄',
  age_range: '年龄段',
  height_cm: '身高',
  weight_kg: '体重',
  home_city: '常住城市',
  city: '常住城市',
  work_location: '常去地点',
  office_location: '公司地点',
  home_address: '家庭住址',
  occupation: '职业',
  job: '职业',
  company: '所在公司',
  wake_time: '起床时间',
  sleep_time: '就寝时间',
  schedule: '作息习惯',
  commute_mode: '通勤方式',
  commute: '通勤方式',
  exercise_habit: '运动习惯',
  diet_preference: '饮食偏好',
  diet: '饮食偏好',
  food_allergy: '饮食忌口',
  coffee_pref: '咖啡偏好',
  coffee_flavor: '咖啡口味',
  drink_pref: '饮品偏好',
  airline_pref: '常乘航司',
  hotel_pref: '酒店偏好',
  travel_pref: '出行偏好',
  communication_style: '沟通偏好',
  tone_pref: '语气偏好',
  language_pref: '语言偏好',
  reminder_pref: '提醒偏好',
  hobby: '兴趣爱好',
  hobbies: '兴趣爱好',
  pet: '宠物',
  family: '家人情况',
  partner: '伴侣',
  current_project: '当前项目',
  goal: '长期目标',
};

function humanizeFactKey(factKey: string, category: string, serverLabel?: string): string {
  if (serverLabel && /[\u4e00-\u9fff]/.test(serverLabel)) return serverLabel;
  const raw = (factKey ?? '').trim();
  if (!raw) return CATEGORY_LABELS[category] ?? '个人记忆';
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;

  const lower = raw.toLowerCase();
  if (FACT_KEY_LABELS[lower]) return FACT_KEY_LABELS[lower];
  if (lower.startsWith('place:')) {
    const tag = lower.slice('place:'.length);
    if (tag === 'home') return '常去地点 · 家';
    if (tag === 'office' || tag === 'work') return '常去地点 · 公司';
    if (tag === 'gym') return '常去地点 · 健身房';
    return '常去地点';
  }
  if (lower.includes('coffee') || lower.includes('tea') || lower.includes('drink')) return '饮品偏好';
  if (lower.includes('food') || lower.includes('diet') || lower.includes('eat')) return '饮食偏好';
  if (lower.includes('sleep') || lower.includes('wake')) return '作息习惯';
  if (lower.includes('commute') || lower.includes('transit')) return '通勤方式';
  if (lower.includes('city') || lower.includes('location') || lower.includes('address')) return '常住与地点';
  if (lower.includes('work') || lower.includes('job') || lower.includes('career')) return '工作与职业';
  if (lower.includes('project')) return '当前项目';
  if (lower.includes('health') || lower.includes('exercise') || lower.includes('sport') || lower.includes('run')) {
    return '运动与健康';
  }
  if (lower.includes('contact') || lower.includes('family') || lower.includes('friend')) return '重要关系';
  if (lower.includes('pref') || lower.includes('like') || lower.includes('favorite')) return '个人偏好';
  return CATEGORY_LABELS[category] ?? '个人记忆';
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const diffDays = Math.floor((now.setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays === 2) return '前天';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function useProfile() {
  return useQuery({
    queryKey: ['memory-profile'],
    queryFn: () => apiFetch<ProfileResponse>('/v1/memory/profile'),
    retry: 1,
  });
}

function useFacts() {
  return useQuery({
    queryKey: ['memory-facts'],
    queryFn: async () => {
      const payload = await apiFetch<{ items?: MemoryFact[] }>('/v1/memory/facts');
      return (payload.items ?? []).filter((fact) => fact.content.trim().length > 0);
    },
    retry: 1,
  });
}

function useEpisodes() {
  return useQuery({
    queryKey: ['memory-episodes'],
    queryFn: async () => {
      const payload = await apiFetch<{ items?: MemoryEpisode[] }>('/v1/memory/episodes?days=30&limit=20');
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

  const [editingFact, setEditingFact] = useState<{ id: string; content: string } | null>(null);
  const [editingProfile, setEditingProfile] = useState<{ key: string; label: string; value: string; ask?: string } | null>(null);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customContent, setCustomContent] = useState('');
  const [customCategory, setCustomCategory] = useState<(typeof CATEGORY_ORDER)[number]>('preference');
  const [rawMode, setRawMode] = useState(false);
  const [fileIndex, setFileIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);

  const profile = useProfile();
  const facts = useFacts();
  const episodes = useEpisodes();
  const files = useMemoryFiles();

  // Router screens can stay mounted while chat learns new facts. React Query's
  // browser-window focus event does not fire when navigating back on native.
  useFocusEffect(useCallback(() => {
    for (const key of ['memory-profile', 'memory-facts', 'memory-episodes', 'memory-files']) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  }, [client]));

  const visibleProfile = presentProfile(profile.data);

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['memory-profile'] });
    void client.invalidateQueries({ queryKey: ['memory-facts'] });
    void client.invalidateQueries({ queryKey: ['memory-episodes'] });
    void client.invalidateQueries({ queryKey: ['memory-files'] });
    void client.invalidateQueries({ queryKey: ['places'] });
    void syncGeofencesFromLearnedPlaces().catch(() => undefined);
  };

  const saveProfileField = useMutation({
    mutationFn: (input: { key: string; value: string }) => {
      if (visibleProfile.ambiguousKeys.has(input.key)) throw new Error('该记录暂时无法独立修改，已避免影响其他记录');
      return apiFetch(`/v1/memory/profile/${encodeURIComponent(input.key)}`, {
        method: 'PATCH',
        body: { value: input.value },
      });
    },
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditingProfile(null);
      invalidate();
    },
    onError: (error) => {
      Alert.alert('保存失败', error instanceof Error ? error.message : '请稍后再试');
    },
  });

  const removeProfileField = useMutation({
    mutationFn: (key: string) => {
      if (visibleProfile.ambiguousKeys.has(key)) throw new Error('该记录暂时无法独立删除，已避免影响其他记录');
      return apiFetch(`/v1/memory/profile/${encodeURIComponent(key)}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      invalidate();
    },
    onError: (error) => Alert.alert('删除失败', error instanceof Error ? error.message : '请稍后再试'),
  });

  const addFact = useMutation({
    mutationFn: (input: { category: string; content: string }) =>
      apiFetch('/v1/memory/facts', {
        method: 'POST',
        body: {
          factKey: `custom_${Date.now()}`,
          category: input.category,
          content: input.content,
          visibility: 'private',
        },
      }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setAddingCustom(false);
      setCustomContent('');
      invalidate();
    },
    onError: (error) => {
      Alert.alert('保存失败', error instanceof Error ? error.message : '请检查内容');
    },
  });

  const saveFact = useMutation({
    mutationFn: (input: { id: string; content: string }) =>
      apiFetch(`/v1/memory/facts/${input.id}`, { method: 'PATCH', body: { content: input.content } }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditingFact(null);
      invalidate();
    },
    onError: (error) => {
      Alert.alert('保存失败', error instanceof Error ? error.message : '请检查内容');
    },
  });

  const removeFact = useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/memory/facts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      invalidate();
    },
  });

  const removeEpisode = useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/memory/episodes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      invalidate();
    },
  });

  const saveFile = useMutation({
    mutationFn: (input: { name: string; content: string }) =>
      apiFetch(`/v1/memory/files/${input.name}`, { method: 'PUT', body: { content: input.content } }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDraft(null);
      invalidate();
    },
  });

  const reset = useMutation({
    mutationFn: () => apiFetch('/v1/memory/reset', { method: 'POST' }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert('已重置', '个人画像、长期偏好与情景记忆已全部清空。');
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

  // Deduplicate profile keys out of the general facts list when already shown in 个人画像
  // so the user doesn't see the exact same slot twice.
  const profileKeys = new Set(visibleProfile.filled.map((item) => item.key));
  const extraFacts = (facts.data ?? []).filter((fact) => !profileKeys.has(fact.factKey));

  const grouped: Array<{ category: string; label: string; items: MemoryFact[] }> = [];
  const placed = new Set<string>();
  for (const category of CATEGORY_ORDER) {
    const items = extraFacts.filter((fact) => fact.category === category);
    if (items.length > 0) {
      items.forEach((item) => placed.add(item.id));
      grouped.push({ category, label: CATEGORY_LABELS[category], items });
    }
  }
  const uncategorized = extraFacts.filter((fact) => !placed.has(fact.id));
  if (uncategorized.length > 0) {
    grouped.push({ category: 'other', label: CATEGORY_LABELS.other, items: uncategorized });
  }

  const activeFile = files.data?.[fileIndex];
  const fileContent = draft ?? activeFile?.content ?? '';
  const profileFilled = visibleProfile.filled;
  const profileMissing = visibleProfile.missing.slice(0, 6);
  const episodeList = episodes.data ?? [];
  const hasAnyMemory = profileFilled.length > 0 || grouped.length > 0 || episodeList.length > 0;
  const isInitialLoading = profile.isLoading && facts.isLoading;

  return (
    <SpecPage header={{ left: 'back', title: '长期记忆' }}>
      <Text testID="memory-summary" style={[Typography.caption, { color: palette.textSecondary }]}>
        在这里查看和修正 Muse 记住的画像与偏好；返回本页会同步最新记忆。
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
      ) : isInitialLoading ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>正在整理你的记忆…</Text>
      ) : (
        <>
          {/* 1. 个人画像 (Mastra WorkingMemory + profile slots) */}
          <SurfaceBlock style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <UserRound size={16} color={palette.accentPrimary} />
              <Text style={{ fontSize: 15, fontWeight: '600', color: palette.textPrimary, flex: 1 }}>
                个人画像
              </Text>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                已了解 {profile.data?.completeness ?? 0}%
              </Text>
            </View>
            <ProgressBar progress={profile.data?.completeness ?? 0} />

            {profileFilled.length > 0 ? (
              <View>
                {profileFilled.map((item, index) => {
                  const isEditing = editingProfile?.key === item.key;
                  return (
                    <View
                      key={item.id}
                      style={{
                        paddingVertical: 10,
                        borderBottomWidth: index === profileFilled.length - 1 ? 0 : hairline,
                        borderBottomColor: palette.borderSubtle,
                      }}>
                      {isEditing ? (
                        <View style={{ gap: 8 }}>
                          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                            {item.label}
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <TextInput
                              value={editingProfile.value}
                              onChangeText={(value) =>
                                setEditingProfile({ ...editingProfile, value })
                              }
                              autoFocus
                              placeholder={`输入${item.label}`}
                              placeholderTextColor={palette.textTertiary}
                              style={[
                                Typography.rowTitle,
                                {
                                  flex: 1,
                                  color: palette.textPrimary,
                                  borderBottomWidth: 1,
                                  borderBottomColor: palette.accentPrimary,
                                  paddingVertical: 4,
                                },
                              ]}
                            />
                            <TextButton
                              label={saveProfileField.isPending ? '保存中…' : '保存'}
                              onPress={() => {
                                if (!editingProfile.value.trim()) return;
                                saveProfileField.mutate({
                                  key: item.key,
                                  value: editingProfile.value.trim(),
                                });
                              }}
                            />
                            <TextButton
                              label="取消"
                              tone="muted"
                              onPress={() => setEditingProfile(null)}
                            />
                          </View>
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <Text
                            style={[
                              Typography.caption,
                              { color: palette.textSecondary, width: 76 },
                            ]}>
                            {item.label}
                          </Text>
                          <Pressable
                            style={{ flex: 1 }}
                            disabled={!item.editable}
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              setEditingProfile({
                                key: item.key,
                                label: item.label,
                                value: item.content,
                              });
                            }}>
                            <Text
                              style={[Typography.rowTitle, { color: palette.textPrimary }]}
                              numberOfLines={2}>
                              {item.content}
                            </Text>
                          </Pressable>
                          {item.editable ? (
                            <TextButton
                              label="忘掉"
                              tone="danger"
                              onPress={() => removeProfileField.mutate(item.key)}
                            />
                          ) : null}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            ) : (
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                还没有记录你的基本画像，聊天中提到称呼、常住城市或作息时 Muse 会自动记住，也可以点下方快捷补充。
              </Text>
            )}

            {visibleProfile.ambiguousKeys.size > 0 ? (
              <View style={{ gap: 4 }}>
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  部分记录暂时无法独立修改或删除，已暂停这些操作，避免影响其他记录。完整内容可在原始 Markdown 查看。
                </Text>
                <TextButton label="查看原始 Markdown" onPress={() => setRawMode(true)} />
              </View>
            ) : null}

            {/* Quick inline editor for a missing profile chip */}
            {editingProfile && !profileFilled.some((item) => item.key === editingProfile.key) ? (
              <View
                style={{
                  gap: 8,
                  paddingTop: 10,
                  borderTopWidth: hairline,
                  borderTopColor: palette.borderSubtle,
                }}>
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  {editingProfile.ask ?? `填写${editingProfile.label}`}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <TextInput
                    value={editingProfile.value}
                    onChangeText={(value) => setEditingProfile({ ...editingProfile, value })}
                    autoFocus
                    placeholder={editingProfile.label}
                    placeholderTextColor={palette.textTertiary}
                    style={[
                      Typography.rowTitle,
                      {
                        flex: 1,
                        color: palette.textPrimary,
                        borderBottomWidth: 1,
                        borderBottomColor: palette.accentPrimary,
                        paddingVertical: 4,
                      },
                    ]}
                  />
                  <TextButton
                    label={saveProfileField.isPending ? '保存中…' : '保存'}
                    onPress={() => {
                      if (!editingProfile.value.trim()) return;
                      saveProfileField.mutate({
                        key: editingProfile.key,
                        value: editingProfile.value.trim(),
                      });
                    }}
                  />
                  <TextButton label="取消" tone="muted" onPress={() => setEditingProfile(null)} />
                </View>
              </View>
            ) : null}

            {profileMissing.length > 0 ? (
              <View style={{ gap: 6, paddingTop: 2 }}>
                <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>
                  点一下可补充（可选）
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {profileMissing.map((field) => (
                    <Pressable
                      key={field.id}
                      disabled={!field.editable}
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        setEditingProfile({
                          key: field.key,
                          label: field.label,
                          value: '',
                          ask: field.ask,
                        });
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 999,
                        backgroundColor: palette.bgCanvas,
                        borderWidth: hairline,
                        borderColor: palette.borderSubtle,
                        opacity: field.editable ? 1 : 0.5,
                      }}>
                      <Plus size={11} color={palette.accentPrimary} />
                      <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                        {field.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </SurfaceBlock>

          {/* 2. 偏好与长期约定 */}
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textSecondary }}>
                偏好与长期约定
              </Text>
              <TextButton
                label={addingCustom ? '收起' : '+ 添加一条'}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setAddingCustom((v) => !v);
                }}
              />
            </View>

            {addingCustom ? (
              <SurfaceBlock style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {CATEGORY_ORDER.map((cat) => {
                    const active = customCategory === cat;
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => setCustomCategory(cat)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 999,
                          backgroundColor: active ? palette.accentPrimary : palette.bgCanvas,
                          borderWidth: hairline,
                          borderColor: active ? palette.accentPrimary : palette.borderSubtle,
                        }}>
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: active ? '600' : '400',
                            color: active ? palette.bubbleUserText : palette.textSecondary,
                          }}>
                          {CATEGORY_LABELS[cat]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  value={customContent}
                  onChangeText={setCustomContent}
                  placeholder="例如：喝拿铁习惯去冰少糖，不吃香菜"
                  placeholderTextColor={palette.textTertiary}
                  multiline
                  style={[
                    Typography.rowTitle,
                    {
                      color: palette.textPrimary,
                      borderBottomWidth: 1,
                      borderBottomColor: palette.accentPrimary,
                      paddingVertical: 6,
                    },
                  ]}
                />
                <PrimaryButton
                  label={addFact.isPending ? '保存中…' : '记入长期记忆'}
                  disabled={!customContent.trim() || addFact.isPending}
                  onPress={() => {
                    const text = customContent.trim();
                    if (!text) return;
                    addFact.mutate({ category: customCategory, content: text });
                  }}
                />
              </SurfaceBlock>
            ) : null}

            {grouped.length === 0 ? (
              !hasAnyMemory ? (
                <SurfaceBlock style={{ paddingVertical: 20, gap: 4 }}>
                  <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>
                    还没有沉淀其他偏好记忆
                  </Text>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    在对话里告诉 Muse 你的饮食忌口、出行习惯或长期项目，它会自动提炼成干净的条目保存在这里。
                  </Text>
                </SurfaceBlock>
              ) : null
            ) : (
              grouped.map((group) => (
                <SurfaceBlock key={group.category} style={{ gap: 2, paddingVertical: 8 }}>
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '600',
                      color: palette.textSecondary,
                      marginBottom: 4,
                    }}>
                    {group.label}
                  </Text>
                  {group.items.map((fact, index) => {
                    const isEditing = editingFact?.id === fact.id;
                    const label = humanizeFactKey(fact.factKey, fact.category, fact.label);
                    const displayBody = formatMemoryContent(fact.content, label, fact.displayContent, fact.factKey);
                    const isPlace = fact.factKey.startsWith('place:');
                    const dateText = formatShortDate(fact.updatedAt);
                    const statusTag =
                      fact.confidence >= 0.85 ? '已确认' : fact.confidence < 0.7 ? '待确认' : null;
                    return (
                      <View
                        key={fact.id}
                        style={{
                          paddingVertical: 10,
                          borderBottomWidth: index === group.items.length - 1 ? 0 : hairline,
                          borderBottomColor: palette.borderSubtle,
                        }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: '600',
                                  color: palette.accentPrimary,
                                }}>
                                {label}
                              </Text>
                              {statusTag ? (
                                <Text style={{ fontSize: 11, color: palette.textTertiary }}>
                                  · {statusTag}
                                </Text>
                              ) : null}
                              {fact.visibility === 'private' ? (
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                                  <Lock size={10} color={palette.textTertiary} />
                                  <Text style={{ fontSize: 11, color: palette.textTertiary }}>
                                    仅内部参考
                                  </Text>
                                </View>
                              ) : null}
                              {dateText ? (
                                <Text style={{ fontSize: 11, color: palette.textTertiary }}>
                                  · {dateText}
                                </Text>
                              ) : null}
                            </View>
                            {isEditing ? (
                              <TextInput
                                value={editingFact.content}
                                onChangeText={(content) => setEditingFact({ id: fact.id, content })}
                                multiline
                                autoFocus
                                style={[
                                  Typography.rowTitle,
                                  {
                                    color: palette.textPrimary,
                                    borderBottomWidth: 1,
                                    borderBottomColor: palette.accentPrimary,
                                    paddingVertical: 2,
                                    marginTop: 2,
                                  },
                                ]}
                              />
                            ) : (
                              <Text
                                onPress={() => {
                                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                  if (isPlace) {
                                    router.push('/settings/places');
                                    return;
                                  }
                                  setEditingFact({ id: fact.id, content: displayBody });
                                }}
                                style={[Typography.rowTitle, { color: palette.textPrimary, lineHeight: 22 }]}>
                                {displayBody}
                              </Text>
                            )}
                          </View>
                          {isEditing ? (
                            <View style={{ gap: 6, alignItems: 'flex-end' }}>
                              <TextButton
                                label={saveFact.isPending ? '保存中…' : '保存'}
                                onPress={() => {
                                  if (!editingFact.content.trim()) return;
                                  saveFact.mutate({
                                    id: editingFact.id,
                                    content: editingFact.content.trim(),
                                  });
                                }}
                              />
                              <TextButton
                                label="取消"
                                tone="muted"
                                onPress={() => setEditingFact(null)}
                              />
                            </View>
                          ) : (
                            <TextButton
                              label={isPlace ? '管理地点' : '忘掉'}
                              tone={isPlace ? 'muted' : 'danger'}
                              onPress={() => isPlace ? router.push('/settings/places') : removeFact.mutate(fact.id)}
                            />
                          )}
                        </View>
                      </View>
                    );
                  })}
                </SurfaceBlock>
              ))
            )}
          </View>

          {/* 3. 近期情景记忆 (dated episodes) */}
          {episodeList.length > 0 ? (
            <SurfaceBlock style={{ gap: 4, paddingVertical: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <Sparkles size={14} color={palette.accentPrimary} />
                <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textSecondary }}>
                  近期情景记忆
                </Text>
              </View>
              {episodeList.map((episode, index) => (
                <View
                  key={episode.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 10,
                    paddingVertical: 9,
                    borderBottomWidth: index === episodeList.length - 1 ? 0 : hairline,
                    borderBottomColor: palette.borderSubtle,
                  }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>
                      {formatShortDate(episode.occurredAt)} ·{' '}
                      {EPISODE_CATEGORY_LABELS[episode.category] ?? '对话要点'}
                    </Text>
                    <Text style={[Typography.rowTitle, { color: palette.textPrimary, lineHeight: 21 }]}>
                      {episode.summary}
                    </Text>
                  </View>
                  <TextButton
                    label="忘掉"
                    tone="danger"
                    onPress={() => removeEpisode.mutate(episode.id)}
                  />
                </View>
              ))}
            </SurfaceBlock>
          ) : null}
        </>
      )}

      <SecondaryButton
        label="清空全部长期记忆"
        labelStyle={{ color: palette.statusDanger }}
        onPress={() =>
          Alert.alert(
            '清空全部长期记忆？',
            '个人画像、生活偏好与近期情景记忆会立即抹除，且无法恢复。',
            [
              { text: '取消', style: 'cancel' },
              { text: '确认清空', style: 'destructive', onPress: () => reset.mutate() },
            ],
          )
        }
      />

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingTop: 2,
        }}>
        <TextButton
          label={importMemory.isPending ? '导入中…' : '导入其他 AI 的记忆'}
          tone="muted"
          onPress={() => void pickImportFile()}
        />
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
