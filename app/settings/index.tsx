import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  Activity,
  Brain,
  ChevronRight,
  Cpu,
  MapPin,
  Moon,
  Pencil,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';

import {
  ListRow,
  PrimaryButton,
  ProgressBar,
  SecondaryButton,
  SpecPage,
  TextButton,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { apiFetch } from '@/src/api/http';
import { resolveEffectiveModelPreference } from '@/src/api/models';
import { showToast } from '@/src/services/toast';
import { displayNameOf, useMemoryFacts } from '@/src/hooks/useDisplayName';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import { getModelSpec } from '@/src/ai/local/modelCatalog';
import { useContextStore } from '@/src/store/useContextStore';
import { useMuseStore } from '@/src/store/useMuseStore';
import {
  ORB_PRESETS,
  loadOnboarding,
  orbColorFor,
  saveOnboarding,
} from '@/src/store/useOnboardingStore';
import { Typography } from '@/src/theme/tokens';

/**
 * 设置总览 — a live Muse orb with editable name and color, today's usage, then
 * four plain-language groups of icon rows with their current value.
 */

type Usage = {
  inputTokens: number;
  outputTokens: number;
  estimatedCostCny: number;
  dailyBudgetCny: number;
  percentUsed: number;
};

const PRECISION_LABEL = { off: '关闭', city: '仅城市', exact: '精确' } as const;
const PROACTIVITY_LABEL = {
  off: '关闭',
  urgent_only: '仅紧急',
  balanced: '适中',
  proactive: '积极',
} as const;

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const palette = useSpecPalette();
  return (
    <View style={{ gap: 2, marginTop: 6 }}>
      <Text
        style={{
          fontSize: 13,
          fontWeight: '600',
          letterSpacing: 0.6,
          color: palette.textTertiary,
          marginBottom: 4,
          paddingLeft: 2,
        }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function SettingsRow({
  icon,
  title,
  description,
  value,
  onPress,
  last,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  value: string;
  onPress: () => void;
  last?: boolean;
}) {
  const palette = useSpecPalette();
  return (
    <ListRow
      last={last}
      onPress={onPress}
      style={{ paddingVertical: 13 }}
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text style={{ fontSize: 13, fontWeight: '500', color: palette.textSecondary }}>{value}</Text>
          <ChevronRight size={16} color={palette.textTertiary} />
        </View>
      }>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 10,
            backgroundColor: palette.bgSubtle,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          {icon}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: palette.textPrimary }}>{title}</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>{description}</Text>
        </View>
      </View>
    </ListRow>
  );
}

export default function SettingsScreen() {
  const palette = useSpecPalette();
  const queryClient = useQueryClient();
  const onboarding = loadOnboarding();
  const facts = useMemoryFacts();
  const userName = displayNameOf(facts) ?? onboarding.userName.trim();
  const device = Device.modelName ?? 'Android';
  const precision = useContextStore((s) => s.settings.locationPrecision);
  const proactivity = useContextStore((s) => s.proactivity);
  const quietHours = useContextStore((s) => s.quietHours);
  const activeSlmId = useLocalModelStore((s) => s.activeSlmId);
  const activeSlmLabel = activeSlmId ? (getModelSpec(activeSlmId)?.shortName ?? '已安装') : '基础';
  const cloudModels = useMuseStore((s) => s.cloudModels);
  const modelPreference = useMuseStore((s) => s.modelPreference);
  const threadModelOverrides = useMuseStore((s) => s.threadModelOverrides);
  const cloudModelLabel = resolveEffectiveModelPreference(
    { cloudModels, modelPreference, threadModelOverrides },
    'main',
  ).chipLabel;
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetInput, setBudgetInput] = useState('15');
  const [budgetSaving, setBudgetSaving] = useState(false);
  const [assistantName, setAssistantName] = useState(onboarding.name.trim() || 'Muse');
  const [orbId, setOrbId] = useState(onboarding.orbId);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(assistantName);

  function saveAssistantName() {
    const next = nameDraft.trim();
    if (!next) {
      showToast('名字不能为空');
      return;
    }
    if (next.length > 20) {
      showToast('名字最多 20 个字');
      return;
    }
    saveOnboarding({ name: next });
    setAssistantName(next);
    setEditingName(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }

  function chooseOrb(nextId: string) {
    saveOnboarding({ orbId: nextId });
    setOrbId(nextId);
    void Haptics.selectionAsync();
  }

  const { data: usage } = useQuery({
    queryKey: ['usage'],
    queryFn: () => apiFetch<Usage>('/v1/usage'),
    refetchInterval: 20_000,
    retry: 1,
  });

  const percent = Math.round(usage?.percentUsed ?? 0);

  return (
    <SpecPage header={{ left: 'back', title: '设置' }}>
      <View style={{ alignItems: 'center', paddingTop: 4, paddingBottom: 2, gap: 8 }}>
        <MuseBall size={104} color={orbColorFor(orbId)} emotion="02" interactive />
        {editingName ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TextInput
              autoFocus
              value={nameDraft}
              onChangeText={setNameDraft}
              maxLength={20}
              returnKeyType="done"
              onSubmitEditing={saveAssistantName}
              accessibilityLabel="修改名字"
              placeholder="给 Muse 起个名字"
              placeholderTextColor={palette.textTertiary}
              style={{
                minWidth: 132,
                maxWidth: 200,
                fontSize: 21,
                fontWeight: '700',
                letterSpacing: -0.4,
                color: palette.textPrimary,
                borderBottomWidth: 1.5,
                borderBottomColor: palette.accentPrimary,
                paddingVertical: 2,
              }}
            />
            <TextButton label="保存" onPress={saveAssistantName} />
            <TextButton label="取消" tone="muted" onPress={() => setEditingName(false)} />
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`修改名字，当前叫 ${assistantName}`}
            onPress={() => {
              setEditingName(true);
              setNameDraft(assistantName);
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.5, color: palette.textPrimary }}>
              {assistantName}
            </Text>
            <Pencil size={14} color={palette.textTertiary} />
          </Pressable>
        )}
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          {userName ? `已连接 · 称呼你为 ${userName}` : '你的个人智能助理 · 已连接'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
          {ORB_PRESETS.map((preset) => {
            const selected = preset.id === orbId;
            return (
              <Pressable
                key={preset.id}
                accessibilityRole="radio"
                accessibilityLabel={preset.label}
                accessibilityState={{ selected }}
                hitSlop={8}
                onPress={() => chooseOrb(preset.id)}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1.5,
                  borderColor: selected ? palette.accentPrimary : 'transparent',
                }}>
                <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: preset.color }} />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View
        style={{
          backgroundColor: palette.bgSubtle,
          borderRadius: 16,
          paddingHorizontal: 16,
          paddingVertical: 14,
          gap: 8,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>今日用量</Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text
              style={{
                fontSize: 14,
                fontWeight: '600',
                fontVariant: ['tabular-nums'],
                color: palette.textPrimary,
              }}>
              {usage ? `¥${usage.estimatedCostCny.toFixed(2)} / ¥${usage.dailyBudgetCny.toFixed(2).replace(/\.00$/, '')}` : '读取中…'}
            </Text>
            <TextButton
              label="调整"
              tone="accent"
              onPress={() => {
                setBudgetInput(usage ? String(usage.dailyBudgetCny) : '15');
                setBudgetModalOpen(true);
              }}
            />
          </View>
        </View>
        <ProgressBar progress={percent} height={4} />
      </View>

      <Modal
        visible={budgetModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setBudgetModalOpen(false)}>
        <Pressable
          onPress={() => setBudgetModalOpen(false)}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.42)',
            justifyContent: 'center',
            paddingHorizontal: 24,
          }}>
          <Pressable
            onPress={() => undefined}
            style={{
              backgroundColor: palette.bgSurface,
              borderRadius: 18,
              padding: 18,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
              gap: 14,
            }}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>
                每日用量上限（¥）
              </Text>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                达到上限后，Muse 会暂停后台整理与主动提醒；你仍可以随时发起对话。
              </Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {[5, 15, 50, 100].map((preset) => {
                const active = Number(budgetInput) === preset;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      setBudgetInput(String(preset));
                    }}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 999,
                      backgroundColor: active ? palette.accentPrimary : palette.bgCanvas,
                      borderWidth: 1,
                      borderColor: active ? palette.accentPrimary : palette.borderSubtle,
                    }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '600',
                        color: active ? '#FFFFFF' : palette.textPrimary,
                      }}>
                      ¥{preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ gap: 6 }}>
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>自定义金额（0.5 – 5000 元）</Text>
              <TextInput
                value={budgetInput}
                onChangeText={setBudgetInput}
                keyboardType="decimal-pad"
                placeholder="例如 15 或 30"
                placeholderTextColor={palette.textTertiary}
                style={{
                  borderWidth: 1,
                  borderColor: palette.borderSubtle,
                  backgroundColor: palette.bgCanvas,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  fontSize: 16,
                  fontWeight: '600',
                  color: palette.textPrimary,
                }}
              />
            </View>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SecondaryButton
                label="取消"
                style={{ flex: 1 }}
                disabled={budgetSaving}
                onPress={() => setBudgetModalOpen(false)}
              />
              <PrimaryButton
                label={budgetSaving ? '保存中…' : '保存'}
                style={{ flex: 1 }}
                disabled={budgetSaving}
                onPress={async () => {
                  const parsed = Number(budgetInput.trim());
                  if (!Number.isFinite(parsed) || parsed < 0.5 || parsed > 5000) {
                    showToast('请输入 0.5 到 5000 之间的有效金额');
                    return;
                  }
                  setBudgetSaving(true);
                  try {
                    await apiFetch('/v1/usage/budget', {
                      method: 'PUT',
                      body: { dailyBudgetCny: parsed },
                    });
                    await queryClient.invalidateQueries({ queryKey: ['usage'] });
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    showToast(`每日用量上限已更新为 ¥${parsed}`);
                    setBudgetModalOpen(false);
                  } catch (error) {
                    showToast(error instanceof Error ? error.message : '保存失败');
                  } finally {
                    setBudgetSaving(false);
                  }
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <SettingsGroup title="陪伴方式">
        <SettingsRow
          icon={<Sparkles size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="主动关心"
          description="Muse 什么时候可以主动找你"
          value={PROACTIVITY_LABEL[proactivity]}
          onPress={() => router.push('/settings/proactivity' as never)}
        />
        <SettingsRow
          icon={<Moon size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="安静时段"
          description="这段时间不打扰你"
          value={quietHours.enabled ? `${quietHours.start}–${quietHours.end}` : '关闭'}
          last
          onPress={() => router.push('/settings/proactivity' as never)}
        />
      </SettingsGroup>

      <SettingsGroup title="关于你">
        <SettingsRow
          icon={<Brain size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="长期记忆"
          description="Muse 记住的关于你的事"
          value={facts ? `${facts.length} 条` : '查看'}
          onPress={() => router.push('/settings/memory' as never)}
        />
        <SettingsRow
          icon={<MapPin size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="生活感知"
          description="位置、运动和日常状态"
          value={PRECISION_LABEL[precision]}
          last
          onPress={() => router.push('/settings/sensing' as never)}
        />
      </SettingsGroup>

      <SettingsGroup title="对话">
        <SettingsRow
          icon={<Cpu size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="对话模型"
          description="选择由哪个模型回复"
          value={cloudModelLabel}
          onPress={() => router.push('/settings/models' as never)}
        />
        <SettingsRow
          icon={<Smartphone size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="本机智能"
          description="不联网也能做简单整理"
          value={activeSlmLabel}
          last
          onPress={() => router.push('/settings/local-ai' as never)}
        />
      </SettingsGroup>

      <SettingsGroup title="安全与连接">
        <SettingsRow
          icon={<ShieldCheck size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="权限管理"
          description="通知、定位、健康等授权"
          value="管理"
          onPress={() => router.push('/settings/android-permissions' as never)}
        />
        <SettingsRow
          icon={<Activity size={17} color={palette.textSecondary} strokeWidth={1.8} />}
          title="连接与诊断"
          description="服务器连接和问题排查"
          value="正常"
          last
          onPress={() => router.push('/settings/infra' as never)}
        />
      </SettingsGroup>

      <Text
        style={{
          textAlign: 'center',
          fontSize: 12,
          color: palette.textTertiary,
          paddingTop: 10,
        }}>
        Muse · {device} · 数据保存在私有服务器
      </Text>
    </SpecPage>
  );
}
