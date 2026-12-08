import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';

type Connector = {
  id: string;
  name: string;
  group: string;
  read: boolean;
  write: boolean;
};

const initial: Connector[] = [
  { id: 'gmail', name: 'Gmail', group: '沟通与日程', read: true, write: false },
  { id: 'calendar', name: 'Calendar', group: '沟通与日程', read: true, write: true },
  { id: 'notion', name: 'Notion', group: '效率', read: true, write: false },
  { id: 'drive', name: 'Google Drive', group: '效率', read: true, write: false },
  { id: 'health', name: 'Apple Health', group: '健康', read: false, write: false },
];

export default function ConnectorsScreen() {
  const [connectors, setConnectors] = useState(initial);

  function toggle(id: string, field: 'read' | 'write') {
    setConnectors((current) =>
      current.map((item) => (item.id === id ? { ...item, [field]: !item[field] } : item)),
    );
  }

  const groups = [...new Set(connectors.map((item) => item.group))];

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Text className="text-sm text-muted-foreground">
        读写权限分开控制。敏感内容（验证码、重置密码链接）会被自动过滤。
      </Text>

      {groups.map((group) => (
        <Card key={group} className="border-border bg-card">
          <CardHeader>
            <CardTitle>{group}</CardTitle>
          </CardHeader>
          <CardContent className="gap-4">
            {connectors
              .filter((item) => item.group === group)
              .map((item) => (
                <View key={item.id} className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-semibold text-foreground">{item.name}</Text>
                    <Badge variant="secondary">
                      <Text>{item.read || item.write ? '已连接' : '未连接'}</Text>
                    </Badge>
                  </View>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-muted-foreground">允许读取</Text>
                    <Switch checked={item.read} onCheckedChange={() => toggle(item.id, 'read')} />
                  </View>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-muted-foreground">允许写入/发送</Text>
                    <Switch checked={item.write} onCheckedChange={() => toggle(item.id, 'write')} />
                  </View>
                </View>
              ))}
          </CardContent>
        </Card>
      ))}
    </ScrollView>
  );
}
