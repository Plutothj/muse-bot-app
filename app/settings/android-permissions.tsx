import * as IntentLauncher from 'expo-intent-launcher';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Platform, ScrollView, View } from 'react-native';
import * as Location from 'expo-location';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import {
  getAssistantRoleState,
  getWakeWordState,
  hasAccessibilityEnabled,
  hasNotificationAccess,
  hasUsageAccess,
  isIgnoringBatteryOptimizations,
  requestAssistantRole,
  startWakeWordListener,
  stopWakeWordListener,
} from '@/src/services/device/nativeAgent';

/**
 * The package id is baked into the build; the details screen needs it as a data
 * URI or the intent resolves to nothing.
 */
const APP_PACKAGE = 'com.anonymous.museapp';

type Status = {
  accessibility: boolean;
  notifications: boolean;
  usage: boolean;
  location: boolean;
  backgroundLocation: boolean;
  batteryExempt: boolean;
};

const ITEMS = [
  {
    key: 'accessibility' as const,
    title: '无障碍服务',
    desc: '跨 App 自动化的核心权限，用于代操作无开放 API 的应用',
  },
  {
    key: 'notifications' as const,
    title: '通知使用权',
    desc: '自动提取取件码与账单，并支持通知栏静默回复',
  },
  {
    key: 'location' as const,
    title: '后台位置权限',
    desc: '用于家 / 公司 / 超市地理围栏触发',
  },
  {
    key: 'battery' as const,
    title: '忽略电池优化',
    desc: '防止国产 ROM 后台杀进程导致围栏与监听失效',
  },
] as const;

export default function AndroidPermissionsScreen() {
  const [status, setStatus] = useState<Status>({
    accessibility: false,
    notifications: false,
    usage: false,
    location: false,
    backgroundLocation: false,
    batteryExempt: false,
  });
  const [wake, setWake] = useState<{ running: boolean; hasModel: boolean; error?: string | null }>({
    running: false,
    hasModel: false,
  });
  const [assistantRole, setAssistantRole] = useState<boolean | null>(null);

  /**
   * Re-reads every grant.
   *
   * Called on focus *and* whenever the app returns to the foreground: the user
   * leaves for system settings, flips a switch there, and comes back — the
   * screen used to keep showing the stale values because the effect only ran on
   * mount.
   */
  const refresh = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    const [accessibility, notifications, usage, location, background, batteryExempt] =
      await Promise.all([
        hasAccessibilityEnabled(),
        hasNotificationAccess(),
        hasUsageAccess(),
        Location.getForegroundPermissionsAsync()
          .then((result) => result.granted)
          .catch(() => false),
        Location.getBackgroundPermissionsAsync()
          .then((result) => result.granted)
          .catch(() => false),
        isIgnoringBatteryOptimizations(),
      ]);
    setStatus({
      accessibility,
      notifications,
      usage,
      location,
      backgroundLocation: background,
      batteryExempt,
    });
    setWake(await getWakeWordState());
    setAssistantRole(await getAssistantRoleState());
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // Coming back from the system dialog does not always re-focus the screen
  // (some OEM dialogs sit above it), so the app-state transition is the backup.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  /**
   * Opens the right system screen for each permission.
   *
   * Every one of these needs its `data` URI: `APPLICATION_DETAILS_SETTINGS`
   * without `package:` resolves to no activity at all, and the empty catch below
   * used to swallow that silently — which is exactly why 去开启 did nothing.
   */
  async function open(key: (typeof ITEMS)[number]['key']) {
    if (Platform.OS !== 'android') return;
    try {
      if (key === 'accessibility') {
        await IntentLauncher.startActivityAsync('android.settings.ACCESSIBILITY_SETTINGS');
        return;
      }
      if (key === 'notifications') {
        await IntentLauncher.startActivityAsync(
          'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
        );
        return;
      }
      if (key === 'location') {
        // Ask in-app first so the OS shows its own rationale; if background is
        // still missing (Android 11+ always routes through the app details
        // page) fall back to that page.
        const foreground = await Location.requestForegroundPermissionsAsync();
        if (!foreground.granted) {
          await IntentLauncher.startActivityAsync(
            'android.settings.APPLICATION_DETAILS_SETTINGS',
            { data: `package:${APP_PACKAGE}` },
          );
          return;
        }
        const background = await Location.requestBackgroundPermissionsAsync();
        if (!background.granted) {
          await IntentLauncher.startActivityAsync(
            'android.settings.APPLICATION_DETAILS_SETTINGS',
            { data: `package:${APP_PACKAGE}` },
          );
        }
        await refresh();
        return;
      }
      // Battery optimisation: the direct request needs the manifest permission
      // as well as the package data URI. If the ROM refuses the dialog, fall
      // back to the app details page instead of failing where the user cannot
      // see it.
      try {
        await IntentLauncher.startActivityAsync(
          'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
          { data: `package:${APP_PACKAGE}` },
        );
      } catch {
        await IntentLauncher.startActivityAsync(
          'android.settings.APPLICATION_DETAILS_SETTINGS',
          { data: `package:${APP_PACKAGE}` },
        );
        Alert.alert(
          '请在应用详情中关闭电池优化',
          '这个系统版本没有提供一键豁免对话框，请在「电池 → 不受限制」中手动关闭。',
        );
      }
      await refresh();
    } catch (error) {
      // Now visible instead of silently doing nothing.
      Alert.alert(
        '无法打开系统设置',
        `请手动前往「设置 → 应用 → Muse」授权。\n${error instanceof Error ? error.message : ''}`,
      );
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
              : item.key === 'location'
                ? status.backgroundLocation
                : item.key === 'battery'
                  ? status.batteryExempt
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
              {item.key === 'location' && status.location && !status.backgroundLocation ? (
                <Text className="text-xs text-muted-foreground">
                  已授予前台定位，后台定位还需要在应用详情里选择「始终允许」。
                </Text>
              ) : null}
              <Button variant="secondary" onPress={() => void open(item.key)}>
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
            <Button
              variant="outline"
              size="sm"
              onPress={() =>
                void IntentLauncher.startActivityAsync('android.settings.USAGE_ACCESS_SETTINGS').catch(
                  () => Alert.alert('无法打开', '请手动前往「设置 → 使用情况访问」授权。'),
                )
              }>
              <Text>去开启</Text>
            </Button>
          </View>
        </CardContent>
      </Card>

      {/* Wake word: the service runs with a microphone foreground notification;
          without a KWS model it falls back to speech-energy gating and says so. */}
      <Card className="border-border bg-card">
        <CardHeader>
          <View className="flex-row items-center justify-between">
            <CardTitle>唤醒词</CardTitle>
            <Badge variant="secondary">
              <Text>{wake.running ? '聆听中' : '未开启'}</Text>
            </Badge>
          </View>
        </CardHeader>
        <CardContent className="gap-3 pt-0">
          <Text className="text-sm text-muted-foreground">
            {wake.hasModel
              ? '说出唤醒词即可唤起语音界面，全程在本机识别。'
              : '未安装离线唤醒词模型，当前仅能做语音能量检测（不会识别具体词句）。把模型放进 App 私有目录 muse-kws/ 后即可启用。'}
          </Text>
          {wake.error ? <Text className="text-sm text-destructive">{wake.error}</Text> : null}
          <Button
            variant={wake.running ? 'destructive' : 'secondary'}
            onPress={async () => {
              try {
                if (wake.running) {
                  await stopWakeWordListener();
                } else {
                  // Returns false when the microphone permission was denied;
                  // the previous version flipped the switch anyway and only the
                  // service-side error text hinted at why.
                  const started = await startWakeWordListener();
                  if (!started) {
                    Alert.alert(
                      '无法开启唤醒词',
                      '需要麦克风权限，并且不能在与其他录音应用冲突时开启。请允许麦克风后重试。',
                    );
                  }
                }
              } finally {
                setWake(await getWakeWordState());
              }
            }}>
            <Text>{wake.running ? '关闭唤醒词' : '开启唤醒词'}</Text>
          </Button>
        </CardContent>
      </Card>

      {/* Digital assistant role: registers Muse under
          Settings → Default apps → Digital assistant. */}
      <Card className="border-border bg-card">
        <CardHeader>
          <View className="flex-row items-center justify-between">
            <CardTitle>系统默认助理</CardTitle>
            <Badge variant="secondary">
              <Text>{assistantRole ? '已设置' : '未设置'}</Text>
            </Badge>
          </View>
        </CardHeader>
        <CardContent className="gap-3 pt-0">
          <Text className="text-sm text-muted-foreground">
            设为默认助理后，长按 Home / 电源键即可唤起 Muse 语音界面。
          </Text>
          <Button
            variant="secondary"
            onPress={async () => {
              // The role dialog is async: `requestAssistantRole` resolves as soon
              // as the intent is dispatched, so re-reading the state immediately
              // always reported "未设置" even when the user accepted. Re-check on
              // the next foreground instead of trusting the instant read.
              await requestAssistantRole();
              setAssistantRole(await getAssistantRoleState());
              Alert.alert(
                '在系统对话框中选择 Muse',
                '如果列表里没有 Muse，请确认「设置 → 应用 → 默认应用 → 数字助理」中已选中 Muse。',
              );
            }}>
            <Text>{assistantRole ? '重新设置默认助理' : '设为默认助理'}</Text>
          </Button>
        </CardContent>
      </Card>
    </ScrollView>
  );
}
