import { useQuery } from '@tanstack/react-query';
import { Gauge } from 'lucide-react-native';
import { View } from 'react-native';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { apiFetch } from '@/src/api/http';
import { useColorScheme } from '@/components/useColorScheme';
import { Colors } from '@/src/theme/tokens';

/**
 * Today's spend and budget.
 *
 * Shown in settings so the cost of the assistant is never a mystery: the user
 * can see which day is expensive and why background work paused itself.
 */

type Usage = {
  dateKey: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostCny: number;
  backgroundPaused: boolean;
  dailyBudgetCny: number;
  percentUsed: number;
  activeRuns: number;
};

export function UsageBudgetCard() {
  const palette = Colors[useColorScheme()];
  const { data } = useQuery({
    queryKey: ['usage'],
    queryFn: () => apiFetch<Usage>('/v1/usage'),
    refetchInterval: 20_000,
    retry: 1,
  });

  const percent = data?.percentUsed ?? 0;
  const barColor =
    percent >= 90 ? palette.statusDanger : percent >= 70 ? palette.statusWarning : palette.statusRunning;

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="flex-row items-center gap-2">
          <Gauge size={15} color={palette.accentPrimary} />
          <Text className="text-sm text-foreground">今日用量与预算</Text>
        </CardTitle>
      </CardHeader>
      <CardContent className="gap-3">
        {!data ? (
          <Text className="text-xs text-muted-foreground">加载中…</Text>
        ) : (
          <>
            <View className="flex-row items-end justify-between">
              <Text className="text-2xl font-semibold text-foreground">
                ¥{data.estimatedCostCny.toFixed(2)}
              </Text>
              <Text className="text-xs text-muted-foreground">
                / ¥{data.dailyBudgetCny.toFixed(0)} · {percent}%
              </Text>
            </View>

            <View className="h-1.5 overflow-hidden rounded-full bg-secondary">
              <View
                className="h-1.5 rounded-full"
                style={{ width: `${Math.min(100, percent)}%`, backgroundColor: barColor }}
              />
            </View>

            <View className="flex-row justify-between">
              <Text className="text-xs text-muted-foreground">
                输入 {(data.inputTokens / 1000).toFixed(1)}k · 输出 {(data.outputTokens / 1000).toFixed(1)}k
              </Text>
              <Text className="text-xs text-muted-foreground">
                {data.activeRuns > 0 ? `${data.activeRuns} 个任务进行中` : '无进行中任务'}
              </Text>
            </View>

            {data.backgroundPaused ? (
              <Text className="text-xs" style={{ color: palette.statusWarning }}>
                今日预算已达上限，后台定时任务与主动推理已自动暂停（手动对话仍可继续）。
              </Text>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
