import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Text, View } from 'react-native';

import { OnboardingShell } from '@/src/components/onboarding/OnboardingShell';
import {
  ListRow,
  PrimaryButton,
  SpecSwitch,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  applyGrantToSensing,
  checkPermission,
  requestPermission,
  type PermissionKey,
} from '@/src/services/permissions/orchestrator';
import { loadOnboarding, saveOnboarding } from '@/src/store/useOnboardingStore';

/**
 * 引导 3 · 权限授权 — one continuous pass for the runtime grants, plus the two
 * system-page grants, and the switch reflects the real OS state (not the tap).
 */

type RowKey = 'location' | 'calendar' | 'health' | 'notifications' | 'accessibility';

const ITEMS: Array<{
  key: RowKey;
  title: string;
  description: string;
}> = [
  { key: 'location', title: '精确位置', description: '实时路况反推与周边检索' },
  { key: 'calendar', title: '日历与闹钟', description: '自动核对冲突并落地提醒' },
  { key: 'health', title: 'Health Connect', description: '睡眠、步数、心率与 HRV' },
  { key: 'notifications', title: '通知提醒', description: '航班变化与待审批事项触达' },
  { key: 'accessibility', title: '无障碍跨 App 自动化', description: '代操作无开放 API 的应用，发送前硬拦截' },
];

export default function PermissionsScreen() {
  const palette = useSpecPalette();
  const initial = loadOnboarding();
  const [enabled, setEnabled] = useState<Record<RowKey, boolean>>({
    location: false,
    calendar: false,
    health: false,
    notifications: false,
    accessibility: false,
  });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const notifications = await import('expo-notifications')
      .then((module) => module.getPermissionsAsync())
      .then((permission) => permission.granted)
      .catch(() => false);
    const [location, calendar, health, accessibility] = await Promise.all([
      checkPermission('location'),
      checkPermission('calendar'),
      checkPermission('health'),
      checkPermission('accessibility'),
    ]);
    setEnabled({ location, calendar, health, notifications, accessibility });
  }, []);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  async function grant(key: RowKey) {
    if (busy) return;
    setBusy(true);
    try {
      if (key === 'notifications') {
        const { enableNotifications } = await import('@/src/notifications');
        const result = await enableNotifications();
        if (!result.granted) return;
        if (result.pushError) {
          console.warn('[onboarding] push registration skipped:', result.pushError);
        }
      } else {
        const result = await requestPermission(key as PermissionKey);
        if (result.ok) await applyGrantToSensing(key as PermissionKey);
        if (result.openedSettings) {
          Alert.alert('已打开系统页面', '完成授权后返回 Muse，开关会自动更新。');
        }
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Chains the three runtime prompts; system-page grants are left to the rows. */
  async function enableBaseline() {
    if (busy) return;
    setBusy(true);
    try {
      for (const key of ['location', 'calendar', 'notifications'] as const) {
        if (key === 'notifications') {
          const granted = await import('expo-notifications')
            .then((module) => module.getPermissionsAsync())
            .then((permission) => permission.granted)
            .catch(() => false);
          if (!granted) {
            const { enableNotifications } = await import('@/src/notifications');
            await enableNotifications();
          }
          continue;
        }
        if (await checkPermission(key)) continue;
        const result = await requestPermission(key);
        if (result.ok) await applyGrantToSensing(key);
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  function finish() {
    saveOnboarding({ permissions: { ...initial.permissions, ...enabled } });
    router.push('/(onboarding)/ready' as never);
  }

  return (
    <OnboardingShell
      step={3}
      onBack={() => router.back()}
      footer={<PrimaryButton label="继续" onPress={finish} />}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>开启需要的能力</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            所有权限按需开启，高风险操作执行前都会单独弹窗确认
          </Text>
        </View>
        <TextButton
          label={busy ? '处理中…' : '一键开启'}
          onPress={() => void enableBaseline()}
          style={{ paddingTop: 6 }}
        />
      </View>

      <View>
        {ITEMS.map((item, index) => (
          <ListRow
            key={item.key}
            last={index === ITEMS.length - 1}
            title={item.title}
            description={item.description}
            onPress={() => void grant(item.key)}
            right={
              <SpecSwitch
                value={enabled[item.key]}
                accessibilityLabel={item.title}
                onChange={() => void grant(item.key)}
              />
            }
          />
        ))}
      </View>
    </OnboardingShell>
  );
}
