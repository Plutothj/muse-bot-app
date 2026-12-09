import * as Calendar from 'expo-calendar';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Location from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';

import { APP_PACKAGE } from '@/src/constants/app';
import { syncDeviceSnapshot } from '@/src/services/context/SensorHub';
import {
  getTelephonyPermissionState,
  hasAccessibilityEnabled,
  hasHealthConnectPermissions,
  hasNotificationAccess,
  hasUsageAccess,
  isHealthConnectAvailable,
  isIgnoringBatteryOptimizations,
  requestHealthConnectPermissions,
} from '@/src/services/device/nativeAgent';
import { useContextStore } from '@/src/store/useContextStore';

/**
 * One source of truth for the permissions Muse actually uses.
 *
 * Android splits these into three request models:
 *  - runtime grants (location, calendar, SMS/call) → an in-app system dialog;
 *  - Health Connect scopes → the system health consent screen;
 *  - special access (accessibility, notification listener, usage, battery) →
 *    a dedicated system settings page that cannot be granted in-app.
 *
 * Every surface (onboarding, permission center, in-chat guidance) calls this
 * module instead of re-implementing intents.
 */

export type PermissionKey =
  | 'location'
  | 'calendar'
  | 'health'
  | 'notifications'
  | 'accessibility'
  | 'usage'
  | 'battery'
  | 'comms'
  | 'call_log'
  | 'photos';

export type PermissionKind = 'runtime' | 'health' | 'settings';

export type PermissionMeta = {
  key: PermissionKey;
  title: string;
  description: string;
  kind: PermissionKind;
};

export const CORE_PERMISSIONS: PermissionMeta[] = [
  {
    key: 'location',
    title: '精确位置',
    description: '路况反推、到家提醒与周边检索',
    kind: 'runtime',
  },
  {
    key: 'calendar',
    title: '日历读写',
    description: '会议冲突、出发时间与日程写入',
    kind: 'runtime',
  },
  {
    key: 'health',
    title: '健康数据',
    description: '睡眠、步数、静息心率与 HRV',
    kind: 'health',
  },
  {
    key: 'notifications',
    title: '通知使用权',
    description: '取件码、账单与通知快捷回复',
    kind: 'settings',
  },
  {
    key: 'accessibility',
    title: '无障碍服务',
    description: '跨 App 代为点击与填写',
    kind: 'settings',
  },
  {
    key: 'usage',
    title: '使用情况访问',
    description: '前台 App 与屏幕时间感知',
    kind: 'settings',
  },
  {
    key: 'battery',
    title: '忽略电池优化',
    description: '后台围栏与提醒不被系统杀掉',
    kind: 'settings',
  },
  {
    key: 'comms',
    title: '短信与拨号',
    description: '审批通过后发送短信或拨号',
    kind: 'runtime',
  },
  {
    key: 'call_log',
    title: '通话记录',
    description: '未接来电与回电建议',
    kind: 'runtime',
  },
  {
    key: 'photos',
    title: '最近截图',
    description: '只读最新一张截图并在本机 OCR',
    kind: 'runtime',
  },
];

/** Runtime grants first, then health, then the settings pages. */
const REQUEST_ORDER: PermissionKey[] = [
  'location',
  'calendar',
  'comms',
  'call_log',
  'photos',
  'health',
  'notifications',
  'accessibility',
  'usage',
  'battery',
];

function photoPermission(): string {
  return Number(Platform.Version) >= 33
    ? 'android.permission.READ_MEDIA_IMAGES'
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
}

export async function checkPermission(key: PermissionKey): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    switch (key) {
      case 'location': {
        const permission = await Location.getForegroundPermissionsAsync();
        return permission.granted;
      }
      case 'calendar': {
        const permission = await Calendar.getCalendarPermissionsAsync();
        return permission.granted;
      }
      case 'health': {
        const available = await isHealthConnectAvailable();
        return available && (await hasHealthConnectPermissions());
      }
      case 'notifications':
        return hasNotificationAccess();
      case 'accessibility':
        return hasAccessibilityEnabled();
      case 'usage':
        return hasUsageAccess();
      case 'battery':
        return isIgnoringBatteryOptimizations();
      case 'comms': {
        const state = await getTelephonyPermissionState();
        return state.sms && state.call;
      }
      case 'call_log':
        return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALL_LOG);
      case 'photos':
        return PermissionsAndroid.check(photoPermission() as never);
      default:
        return false;
    }
  } catch {
    return false;
  }
}

export async function checkAll(): Promise<Record<PermissionKey, boolean>> {
  const entries = await Promise.all(
    CORE_PERMISSIONS.map(async (permission) => [permission.key, await checkPermission(permission.key)] as const),
  );
  return Object.fromEntries(entries) as Record<PermissionKey, boolean>;
}

async function appDetails(): Promise<void> {
  await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', {
    data: `package:${APP_PACKAGE}`,
  });
}

/**
 * Requests a grant. `openedSettings` means the user has to toggle something in
 * a system page and come back; callers should then re-check on AppState active.
 */
export async function requestPermission(
  key: PermissionKey,
): Promise<{ ok: boolean; openedSettings: boolean }> {
  if (Platform.OS !== 'android') return { ok: false, openedSettings: false };
  try {
    switch (key) {
      case 'location': {
        const foreground = await Location.requestForegroundPermissionsAsync();
        if (!foreground.granted) {
          await appDetails();
          return { ok: false, openedSettings: true };
        }
        // Background is a separate Android 11+ step; foreground alone is enough
        // for the in-app sensing features, so a refusal does not fail the grant.
        await Location.requestBackgroundPermissionsAsync().catch(() => undefined);
        return { ok: true, openedSettings: false };
      }
      case 'calendar': {
        const permission = await Calendar.requestCalendarPermissionsAsync();
        if (!permission.granted) {
          await appDetails();
          return { ok: false, openedSettings: true };
        }
        return { ok: true, openedSettings: false };
      }
      case 'health': {
        const opened = await requestHealthConnectPermissions();
        return { ok: false, openedSettings: opened };
      }
      case 'comms': {
        const result = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.SEND_SMS,
          PermissionsAndroid.PERMISSIONS.CALL_PHONE,
        ]);
        const sms = result[PermissionsAndroid.PERMISSIONS.SEND_SMS] === PermissionsAndroid.RESULTS.GRANTED;
        const call = result[PermissionsAndroid.PERMISSIONS.CALL_PHONE] === PermissionsAndroid.RESULTS.GRANTED;
        return { ok: sms && call, openedSettings: false };
      }
      case 'call_log': {
        const result = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
        );
        return { ok: result === PermissionsAndroid.RESULTS.GRANTED, openedSettings: false };
      }
      case 'photos': {
        const result = await PermissionsAndroid.request(photoPermission() as never);
        return { ok: result === PermissionsAndroid.RESULTS.GRANTED, openedSettings: false };
      }
      case 'notifications': {
        await IntentLauncher.startActivityAsync(
          'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
        );
        return { ok: false, openedSettings: true };
      }
      case 'accessibility': {
        await IntentLauncher.startActivityAsync('android.settings.ACCESSIBILITY_SETTINGS');
        return { ok: false, openedSettings: true };
      }
      case 'usage': {
        await IntentLauncher.startActivityAsync('android.settings.USAGE_ACCESS_SETTINGS');
        return { ok: false, openedSettings: true };
      }
      case 'battery': {
        try {
          await IntentLauncher.startActivityAsync(
            'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
            { data: `package:${APP_PACKAGE}` },
          );
        } catch {
          await appDetails();
        }
        return { ok: false, openedSettings: true };
      }
      default:
        return { ok: false, openedSettings: false };
    }
  } catch {
    return { ok: false, openedSettings: false };
  }
}

/**
 * Mirrors a system grant into the sensing store, then refreshes the snapshot.
 *
 * Without this the user could grant precise location and still have
 * `locationPrecision: 'off'` inside the app, which is exactly the split state
 * that made the agent answer "no location".
 */
export async function applyGrantToSensing(key: PermissionKey): Promise<void> {
  const store = useContextStore.getState();
  if (key === 'location') {
    const precision = store.settings.locationPrecision;
    store.setSettings({ locationPrecision: precision === 'off' ? 'exact' : precision });
    await syncDeviceSnapshot();
    return;
  }
  if (key === 'calendar') {
    store.setSettings({ calendar: true });
    await syncDeviceSnapshot();
    return;
  }
  if (key === 'health') {
    store.setSettings({ health: true });
    await syncDeviceSnapshot();
  }
}

/** Runs the first ungranted permission; settings pages stop the loop. */
export async function requestNextMissing(): Promise<{
  key: PermissionKey | null;
  ok: boolean;
  openedSettings: boolean;
}> {
  for (const key of REQUEST_ORDER) {
    if (await checkPermission(key)) continue;
    const result = await requestPermission(key);
    if (result.ok) await applyGrantToSensing(key);
    return { key, ...result };
  }
  return { key: null, ok: true, openedSettings: false };
}
