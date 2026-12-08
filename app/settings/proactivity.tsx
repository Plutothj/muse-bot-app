import { Check } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { useContextStore } from '@/src/store/useContextStore';
import type { ProactivityLevel } from '@/src/types/context';

const options: Array<{ id: ProactivityLevel; label: string; description: string }> = [
  { id: 'off', label: '关闭主动消息', description: '只在对话中回应' },
  { id: 'urgent_only', label: '仅紧急与待审批', description: '只推送高优先级事件' },
  { id: 'balanced', label: '平衡（默认）', description: '重要变化主动提醒，其余静默' },
  { id: 'proactive', label: '积极建议', description: '更频繁地给出建议与简报' },
];

export default function ProactivityScreen() {
  const scheme = useColorScheme();
  const palette = scheme === 'dark' ? '#FAFAFA' : '#171717';
  const proactivity = useContextStore((s) => s.proactivity);
  const setProactivity = useContextStore((s) => s.setProactivity);
  const quietHours = useContextStore((s) => s.quietHours);
  const setQuietHours = useContextStore((s) => s.setQuietHours);

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>主动消息频率</CardTitle>
        </CardHeader>
        <CardContent className="gap-2">
          {options.map((option) => {
            const active = proactivity === option.id;
            return (
              <Text
                key={option.id}
                onPress={() => setProactivity(option.id)}
                className={`rounded-lg border p-3 text-sm ${
                  active ? 'border-primary bg-secondary text-foreground' : 'border-border text-muted-foreground'
                }`}>
                {active ? '✓ ' : ''}
                {option.label} · {option.description}
              </Text>
            );
          })}
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>免打扰时段</CardTitle>
        </CardHeader>
        <CardContent className="gap-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">启用 Quiet Hours</Text>
            <Switch
              checked={quietHours.enabled}
              onCheckedChange={(enabled) => setQuietHours({ enabled })}
            />
          </View>
          <View className="flex-row gap-3">
            <View className="flex-1 gap-2">
              <Label>开始</Label>
              <Input
                value={quietHours.start}
                onChangeText={(start) => setQuietHours({ start })}
                placeholder="22:30"
              />
            </View>
            <View className="flex-1 gap-2">
              <Label>结束</Label>
              <Input
                value={quietHours.end}
                onChangeText={(end) => setQuietHours({ end })}
                placeholder="07:30"
              />
            </View>
          </View>
          <View className="flex-row items-center gap-2">
            <Check size={14} color={palette} />
            <Text className="text-xs text-muted-foreground">
              紧急事件（航班取消、截止前 2 小时）仍会触达
            </Text>
          </View>
        </CardContent>
      </Card>
    </ScrollView>
  );
}
