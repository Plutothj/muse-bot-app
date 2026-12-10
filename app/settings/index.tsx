import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';

import {
  ListRow,
  PrimaryButton,
  ProgressBar,
  SecondaryButton,
  SpecPage,
  SurfaceBlock,
  TextButton,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { apiFetch } from '@/src/api/http';
import { resolveEffectiveModelPreference } from '@/src/api/models';
import { showToast } from '@/src/services/toast';
import { displayNameOf, useMemoryFacts } from '@/src/hooks/useDisplayName';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import { getModelSpec } from '@/src/ai/local/modelCatalog';
import { useContextStore } from '@/src/store/useContextStore';
import { useMuseStore } from '@/src/store/useMuseStore';
import { loadOnboarding } from '@/src/store/useOnboardingStore';
import { Typography } from '@/src/theme/tokens';

/**
 * 设置总览 — identity + today's inference budget in one surface block, then six
 * hairline rows with their current value on the right.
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

export default function SettingsScreen() {
  const palette = useSpecPalette();
  const queryClient = useQueryClient();
  const onboarding = loadOnboarding();
  const facts = useMemoryFacts();
  const name = displayNameOf(facts) ?? (onboarding.userName.trim() || onboarding.name);
  const device = Device.modelName ?? 'Android';
  const precision = useContextStore((s) => s.settings.locationPrecision);
  const proactivity = useContextStore((s) => s.proactivity);
  const activeSlmId = useLocalModelStore((s) => s.activeSlmId);
  const activeSlmLabel = activeSlmId ? (getModelSpec(activeSlmId)?.shortName ?? '已安装') : '仅 L0 规则';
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

  const { data: usage } = useQuery({
    queryKey: ['usage'],
    queryFn: () => apiFetch<Usage>('/v1/usage'),
    refetchInterval: 20_000,
    retry: 1,
  });

  const percent = Math.round(usage?.percentUsed ?? 0);
  const tokens = usage ? (usage.inputTokens + usage.outputTokens) / 1000 : 0;
  const initial = name.trim().charAt(0) || 'M';

  return (
    <SpecPage header={{ left: 'back' }} title="设置">
      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: palette.accentPrimary,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '700' }}>{initial}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: palette.textPrimary }}>{name}</Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 1 }]} numberOfLines={1}>
              {device} · 私有部署在线
            </Text>
          </View>
        </View>

        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: palette.borderSubtle,
            marginTop: 14,
            paddingTop: 12,
            gap: 6,
          }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>今日推理预算</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>
                {usage ? `${percent}% · ¥${usage.estimatedCostCny.toFixed(2)} / ¥${usage.dailyBudgetCny.toFixed(2).replace(/\.00$/, '')}` : '读取中…'}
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
          <ProgressBar progress={percent} />
          {usage && tokens > 0 ? (
            <Text style={{ fontSize: 12, color: palette.textTertiary }}>
              今日已用 {tokens.toFixed(1)}k tokens
            </Text>
          ) : null}
        </View>
      </SurfaceBlock>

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
                设置每日推理预算（¥）
              </Text>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                达到每日预算上限后，后台主动扫描会自动暂停；你仍可手动发起对话。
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
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>自定义金额（支持 0.5 – 5000 元）</Text>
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
                    showToast(`每日推理预算已更新为 ¥${parsed}`);
                    setBudgetModalOpen(false);
                  } catch (error) {
                    showToast(error instanceof Error ? error.message : '保存预算失败');
                  } finally {
                    setBudgetSaving(false);
                  }
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <View>
        <ListRow
          title="情境感知"
          description="定位精度、运动、健康与剪贴板"
          value={`${PRECISION_LABEL[precision]} `}
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {PRECISION_LABEL[precision]}
              </Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/sensing' as never)}
        />
        <ListRow
          title="主动性与勿扰"
          description="每日触达频率与夜间勿扰时段"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {PROACTIVITY_LABEL[proactivity]}
              </Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/proactivity' as never)}
        />
        <ListRow
          title="长期记忆"
          description="查看或忘掉 Muse 记住的个人事实"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {facts ? `${facts.length} 条` : '查看'}
              </Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/memory' as never)}
        />
        <ListRow
          title="云端模型与思考"
          description="切换预设/自定义模型、Auto 智能路由与思考等级"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {cloudModelLabel}
              </Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/models' as never)}
        />
        <ListRow
          title="端侧隐私 AI 中心"
          description="下载与管理本机预处理小模型（Qwen3 / 向量 / OCR）"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {activeSlmLabel}
              </Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/local-ai' as never)}
        />
        <ListRow
          title="系统权限中心"
          description="通知、精准定位、健康、无障碍与后台保活"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>管理</Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/android-permissions' as never)}
        />
        <ListRow
          last
          title="连接器、服务器与诊断"
          description="MCP 工具、私有网关与实时延迟"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>正常</Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/infra' as never)}
        />
      </View>
    </SpecPage>
  );
}
