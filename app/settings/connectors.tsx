import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Alert, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { apiFetch } from '@/src/api/http';

/**
 * Connector permissions.
 *
 * The switches are real: they are read and written server-side, and the agent
 * consults them before fetching or sending. Before this, the whole screen was a
 * `useState` — navigating away silently reset every toggle.
 */
type ConnectorSwitch = { read: boolean; write: boolean };
type ConnectorMap = Record<string, ConnectorSwitch>;

type ConnectorMeta = { id: string; name: string; group: string };

const META: ConnectorMeta[] = [
  { id: 'gmail', name: 'Gmail', group: '沟通与日程' },
  { id: 'calendar', name: 'Calendar', group: '沟通与日程' },
  { id: 'notion', name: 'Notion', group: '效率' },
  { id: 'drive', name: 'Google Drive', group: '效率' },
  { id: 'health', name: 'Health Connect', group: '健康' },
];

export default function ConnectorsScreen() {
  const client = useQueryClient();

  const { data: connectors = {} } = useQuery({
    queryKey: ['connectors'],
    queryFn: async () => {
      const payload = await apiFetch<{ connectors?: ConnectorMap }>('/v1/connectors');
      return payload.connectors ?? {};
    },
    staleTime: 15_000,
    retry: 1,
  });

  const update = useMutation({
    mutationFn: (input: { id: string; patch: Partial<ConnectorSwitch> }) =>
      apiFetch<{ connectors: ConnectorMap }>(`/v1/connectors/${input.id}`, {
        method: 'POST',
        body: input.patch,
      }),
    // Optimistic: a switch must not lag behind the finger.
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: ['connectors'] });
      const previous = client.getQueryData<ConnectorMap>(['connectors']) ?? {};
      const current = previous[input.id] ?? { read: false, write: false };
      const next: ConnectorSwitch = {
        read: input.patch.read ?? current.read,
        write: input.patch.write ?? current.write,
      };
      if (next.write) next.read = true;
      client.setQueryData<ConnectorMap>(['connectors'], { ...previous, [input.id]: next });
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) client.setQueryData(['connectors'], context.previous);
      Alert.alert('保存失败', error instanceof Error ? error.message : '请稍后再试');
    },
    onSuccess: (result) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      client.setQueryData(['connectors'], result.connectors);
    },
  });

  const groups = [...new Set(META.map((item) => item.group))];

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Text className="text-sm text-muted-foreground">
        读写权限分开控制。允许写入会自动开启读取；敏感内容（验证码、重置密码链接）会被自动过滤。
      </Text>

      {groups.map((group) => (
        <Card key={group} className="border-border bg-card">
          <CardHeader>
            <CardTitle>{group}</CardTitle>
          </CardHeader>
          <CardContent className="gap-4">
            {META.filter((item) => item.group === group).map((item) => {
              const state = connectors[item.id] ?? { read: false, write: false };
              return (
                <View key={item.id} className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-semibold text-foreground">{item.name}</Text>
                    <Badge variant="secondary">
                      <Text>{state.read || state.write ? '已连接' : '未连接'}</Text>
                    </Badge>
                  </View>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-muted-foreground">允许读取</Text>
                    <Switch
                      checked={state.read}
                      disabled={update.isPending}
                      onCheckedChange={(value) =>
                        update.mutate({ id: item.id, patch: { read: value } })
                      }
                    />
                  </View>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-muted-foreground">允许写入 / 发送</Text>
                    <Switch
                      checked={state.write}
                      disabled={update.isPending}
                      onCheckedChange={(value) =>
                        update.mutate({ id: item.id, patch: { write: value } })
                      }
                    />
                  </View>
                </View>
              );
            })}
          </CardContent>
        </Card>
      ))}
    </ScrollView>
  );
}
