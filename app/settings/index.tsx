import { router } from 'expo-router';
import { ChevronRight, MapPin, Plug, Sparkles, Brain, Radar, ShieldCheck, Bug, Server, type LucideIcon } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { UsageBudgetCard } from '@/src/components/settings/UsageBudgetCard';
import { ProfileCard } from '@/src/components/settings/ProfileCard';

const rows: Array<{
  href: string;
  title: string;
  description: string;
  icon: LucideIcon;
  badge?: string;
}> = [
  {
    href: '/settings/connectors',
    title: '应用互联',
    description: 'Gmail · 日历 · Notion · 健康数据',
    icon: Plug,
    badge: '4 个',
  },
  {
    href: '/settings/places',
    title: '常去地点',
    description: '家、公司、健身房 — 用于通勤与位置理解',
    icon: MapPin,
  },
  {
    href: '/settings/memory',
    title: '记忆中心',
    description: '查看、编辑或重置 Muse 记住你的事实',
    icon: Brain,
  },
  {
    href: '/settings/proactivity',
    title: '主动性',
    description: '主动消息频率与免打扰时段',
    icon: Sparkles,
  },
  {
    href: '/settings/sensing',
    title: '感知与上下文',
    description: '位置精度、运动、外设与调试模拟器',
    icon: Radar,
  },
  {
    href: '/settings/android-permissions',
    title: 'Android 权限',
    description: '无障碍、通知使用权、电池优化与后台定位',
    icon: ShieldCheck,
  },
  {
    href: '/settings/server',
    title: '服务端连接',
    description: 'API 地址与访问 Token',
    icon: Server,
  },
  {
    href: '/settings/diagnostics',
    title: '诊断日志',
    description: '最近运行事件，可一键导出 JSON',
    icon: Bug,
  },
] as const;

export default function SettingsScreen() {
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>Muse 身份</CardTitle>
        </CardHeader>
        <CardContent className="gap-1">
          <Text className="text-base font-semibold text-foreground">Muse</Text>
          <Text className="text-sm text-muted-foreground">7×24 小时在线的个人助理</Text>
          <Badge variant="secondary" className="mt-2 self-start">
            <Text>已启用</Text>
          </Badge>
        </CardContent>
      </Card>

      <ProfileCard />
      <UsageBudgetCard />

      {rows.map(({ href, title, description, icon: Icon, badge }) => (
        <Pressable key={href} onPress={() => router.push(href as never)}>
            <Card className="border-border bg-card">
              <CardContent className="flex-row items-center gap-3 pt-0">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-secondary">
                  <Icon size={20} className="text-foreground" />
                </View>
                <View className="flex-1">
                  <Text className="text-base font-semibold text-foreground">{title}</Text>
                  <Text className="text-sm text-muted-foreground">{description}</Text>
                </View>
                {badge ? (
                  <Badge variant="secondary">
                    <Text>{badge}</Text>
                  </Badge>
                ) : null}
                <ChevronRight size={18} className="text-muted-foreground" />
              </CardContent>
            </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
