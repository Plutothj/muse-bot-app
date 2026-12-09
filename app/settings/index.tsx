import { useQuery } from '@tanstack/react-query';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Text, View } from 'react-native';

import {
  ListRow,
  ProgressBar,
  SpecPage,
  SurfaceBlock,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { apiFetch } from '@/src/api/http';
import { displayNameOf, useMemoryFacts } from '@/src/hooks/useDisplayName';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import { getModelSpec } from '@/src/ai/local/modelCatalog';
import { useContextStore } from '@/src/store/useContextStore';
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
  const onboarding = loadOnboarding();
  const facts = useMemoryFacts();
  const name = displayNameOf(facts) ?? (onboarding.userName.trim() || onboarding.name);
  const device = Device.modelName ?? 'Android';
  const precision = useContextStore((s) => s.settings.locationPrecision);
  const proactivity = useContextStore((s) => s.proactivity);
  const activeSlmId = useLocalModelStore((s) => s.activeSlmId);
  const activeSlmLabel = activeSlmId ? (getModelSpec(activeSlmId)?.shortName ?? '已安装') : '仅 L0 规则';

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
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>今日推理预算</Text>
            <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>
              {usage ? `${percent}% · ¥${usage.estimatedCostCny.toFixed(2)} / ¥${usage.dailyBudgetCny.toFixed(0)}` : '读取中…'}
            </Text>
          </View>
          <ProgressBar progress={percent} />
          {usage && tokens > 0 ? (
            <Text style={{ fontSize: 12, color: palette.textTertiary }}>
              今日已用 {tokens.toFixed(1)}k tokens
            </Text>
          ) : null}
        </View>
      </SurfaceBlock>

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
          title="常去地点"
          description="家、公司与地理围栏半径"
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>查看</Text>
              <ChevronRight size={16} color={palette.textTertiary} />
            </View>
          }
          onPress={() => router.push('/settings/places' as never)}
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
