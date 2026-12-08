import * as IntentLauncher from 'expo-intent-launcher';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import {
  hasAccessibilityEnabled,
  hasNotificationAccess,
  hasUsageAccess,
} from '@/src/services/device/nativeAgent';

const ITEMS = [
  {
    key: 'accessibility' as const,
    title: '无障碍服务',
    desc: '跨 App 自动化的核心权限，用于代操作无开放 API 的应用',
    action: 'android.settings.ACCESSIBILITY_SETTINGS',
  },
  {
    key: 'notifications' as const,
    title: '通知使用权',
    desc: '自动提取取件码与账单，并支持通知栏静默回复',
    action: 'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
  },
  {
    key: 'battery' as const,
    title: '忽略电池优化',
    desc: '防止国产 ROM 后台杀进程导致围栏与监听失效',
    action: 'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  },
  {
    key: 'location' as const,
    title: '后台位置权限',
    desc: '用于家 / 公司 / 超市地理围栏触发',
    action: 'android.settings.APPLICATION_DETAILS_SETTINGS',
  },
];

export default function AndroidPermissionsScreen() {
  const [status, setStatus] = useState<Record<string, boolean>>({});

  useEffect(() => {
    (async () => {
      if (Platform.OS !== 'android') return;
      setStatus({
        accessibility: await hasAccessibilityEnabled(),
        notifications: await hasNotificationAccess(),
        usage: await hasUsageAccess(),
      });
    })();
  }, []);

  async function open(action: string) {
    if (Platform.OS !== 'android') return;
    try {
      await IntentLauncher.startActivityAsync(action);
    } catch {
      // Some ROMs rename these intents; the user can still navigate manually.
    }
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Text className="text-sm text-muted-foreground">
        这些权限只在你主动开启后生效，随时可关闭。敏感操作（支付、转账、发送消息）在执行前一定会暂停并要求你亲自确认。
      </Text>

      {ITEMS.map((item) => {
        const enabled =
          item.key === 'accessibility'
            ? status.accessibility
            : item.key === 'notifications'
              ? status.notifications
              : undefined;
        return (
          <Card key={item.key} className="border-border bg-card">
            <CardHeader>
              <View className="flex-row items-center justify-between">
                <CardTitle>{item.title}</CardTitle>
                {enabled === undefined ? null : (
                  <Badge variant="secondary">
                    <Text>{enabled ? '已开启' : '未开启'}</Text>
                  </Badge>
                )}
              </View>
            </CardHeader>
            <CardContent className="gap-3 pt-0">
              <Text className="text-sm text-muted-foreground">{item.desc}</Text>
              <Button variant="secondary" onPress={() => open(item.action)}>
                <Text>去开启</Text>
              </Button>
            </CardContent>
          </Card>
        );
      })}

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>使用情况访问</CardTitle>
        </CardHeader>
        <CardContent className="gap-3 pt-0">
          <Text className="text-sm text-muted-foreground">
            仅在每日复盘时汇总 Top 5 应用前台时长，不上传明细
          </Text>
          <View className="flex-row items-center justify-between">
            <Badge variant="secondary">
              <Text>{status.usage ? '已开启' : '未开启'}</Text>
            </Badge>
            <Button variant="outline" size="sm" onPress={() => open('android.settings.USAGE_ACCESS_SETTINGS')}>
              <Text>去开启</Text>
            </Button>
          </View>
        </CardContent>
      </Card>
    </ScrollView>
  );
}
