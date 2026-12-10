import { requestRecordingPermissionsAsync, getRecordingPermissionsAsync } from 'expo-audio';
import * as Calendar from 'expo-calendar';
import * as Contacts from 'expo-contacts';
import * as ImagePicker from 'expo-image-picker';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Linking, PermissionsAndroid, Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

import { APP_PACKAGE } from '@/src/constants/app';
import { enableNotifications } from '@/src/notifications';
import { syncDeviceSnapshot } from '@/src/services/context/SensorHub';
import {
  getAccessibilityState,
  getCallState,
  getLocationProvidersState,
  getNativeLastKnownLocation,
  getNativeMotionSnapshot,
  getNotificationListenerState,
  getTelephonyPermissionState,
  getUsageSummary,
  getWakeWordState,
  hasPhotoAccess,
  hasUsageAccess,
  isForegroundServiceRunning,
  isIgnoringBatteryOptimizations,
  readCallLog,
  readUiTree,
  restartCallStateObserver,
  shouldShowPermissionRationale,
} from '@/src/services/device/nativeAgent';
import { getDailyMotionState } from '@/src/services/context/MotionTracker';
import { readDeviceStatus } from '@/src/services/device/liveSensors';
import { useContextStore } from '@/src/store/useContextStore';
import {
  PERMISSION_BY_KEY,
  PERMISSION_CATALOG,
  WIZARD_ORDER,
  normalizePermissionKey,
  type LegacyPermissionKey,
  type PermissionKey,
  type PermissionKind,
  type PermissionMeta,
  type PermissionStatus,
  type PermissionTier,
} from './catalog';

export {
  ONBOARDING_PERMISSION_KEYS,
  PERMISSION_BY_KEY,
  PERMISSION_CATALOG,
  TIER_META,
  WIZARD_ORDER,
  normalizePermissionKey,
  permissionsByTier,
  type LegacyPermissionKey,
  type PermissionKey,
  type PermissionKind,
  type PermissionMeta,
  type PermissionStatus,
  type PermissionTier,
} from './catalog';

/** Legacy alias kept so existing imports keep compiling cleanly. */
export const CORE_PERMISSIONS: PermissionMeta[] = PERMISSION_CATALOG;

export type PermissionCheckResult = {
  key: PermissionKey;
  status: PermissionStatus;
  /** Short pill label, e.g. '已开启' / '仅使用时' / '需去设置' / '未开启' */
  badge: string;
  /** Optional contextual detail shown below the title or inside Primer. */
  detail?: string;
  /** True when the OS will still show an in-app runtime dialog. */
  canAskAgain?: boolean;
  /** Fine-grained flags for screens that need sub-state (e.g. fg vs bg location). */
  meta?: Record<string, boolean | string | number>;
};

export type PermissionRequestOutcome = {
  key: PermissionKey;
  /** Convenience: true when `granted` or usable `partial` (e.g. fg location, selected photos). */
  ok: boolean;
  status: PermissionStatus;
  result: PermissionCheckResult;
  /** True only when a system settings screen was intentionally opened. */
  openedSettings: boolean;
  /** True when the user declined the OS dialog on this attempt. */
  userDeclined: boolean;
  /** True when the OS permanently suppressed the dialog and settings guidance is needed. */
  needsSettingsRedirect: boolean;
  message?: string;
};

/** Compact map uploaded in LiveContextSnapshot so the cloud brain knows what the phone can do. */
export type DevicePermissionSummary = {
  postNotifications: boolean;
  location: 'always' | 'foreground' | 'denied';
  calendar: boolean;
  batteryExempt: boolean;
  motion: boolean;
  health: 'granted' | 'partial' | 'denied' | 'unavailable';
  notificationListener: boolean;
  usage: boolean;
  contacts: boolean;
  microphone: boolean;
  camera: boolean;
  accessibility: boolean;
  sms: boolean;
  call: boolean;
  callLog: boolean;
  phoneState: boolean;
  photos: 'granted' | 'limited' | 'denied';
};

const permStorage = createMMKV({ id: 'muse-permissions' });

function markAsked(key: PermissionKey): void {
  try {
    permStorage.set(`asked:${key}`, true);
  } catch {
    // Non-fatal.
  }
}

function wasAskedBefore(key: PermissionKey): boolean {
  try {
    return permStorage.getBoolean(`asked:${key}`) === true;
  } catch {
    return false;
  }
}

function photoPermissionName(): string {
  return Number(Platform.Version) >= 33
    ? 'android.permission.READ_MEDIA_IMAGES'
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
}

function isAndroid(): boolean {
  return Platform.OS === 'android';
}

function isWeb(): boolean {
  return Platform.OS === 'web';
}

async function detectBlockedRuntime(
  key: PermissionKey,
  androidPermission: string,
): Promise<boolean> {
  if (!isAndroid() || !wasAskedBefore(key)) return false;
  // On Android, once asked at least once: if not granted AND shouldShowRationale is explicitly false,
  // the user chose "Don't ask again". If activity is unavailable (`null`), do not guess blocked.
  const canShow = await shouldShowPermissionRationale(androidPermission);
  if (canShow === null) return false;
  return !canShow;
}

// ---------------------------------------------------------------------------
// System settings navigation helpers (only invoked explicitly by user action)
// ---------------------------------------------------------------------------

/** Opens Muse's own Android App Details page (also where "允许受限设置" lives). */
export async function openAppDetailsSettings(): Promise<boolean> {
  if (isWeb()) return false;
  if (isAndroid()) {
    try {
      await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', {
        data: `package:${APP_PACKAGE}`,
      });
      return true;
    } catch {
      // Fall through to Linking.openSettings().
    }
  }
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

/** Opens the system settings page directly relevant to a permission key. */
export async function openPermissionSystemSettings(
  rawKey: LegacyPermissionKey,
): Promise<boolean> {
  const key = normalizePermissionKey(rawKey);
  if (isWeb()) return false;
  if (!isAndroid()) {
    return openAppDetailsSettings();
  }

  try {
    switch (key) {
      case 'post_notifications':
        try {
          await IntentLauncher.startActivityAsync('android.settings.APP_NOTIFICATION_SETTINGS', {
            extra: { 'android.provider.extra.APP_PACKAGE': APP_PACKAGE },
          });
          return true;
        } catch {
          return openAppDetailsSettings();
        }
      case 'notification_listener':
        await IntentLauncher.startActivityAsync(
          'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
        );
        return true;
      case 'accessibility':
        await IntentLauncher.startActivityAsync('android.settings.ACCESSIBILITY_SETTINGS');
        return true;
      case 'usage':
        await IntentLauncher.startActivityAsync('android.settings.USAGE_ACCESS_SETTINGS');
        return true;
      case 'battery':
        try {
          await IntentLauncher.startActivityAsync(
            'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
            { data: `package:${APP_PACKAGE}` },
          );
          return true;
        } catch {
          return openAppDetailsSettings();
        }
      default:
        return openAppDetailsSettings();
    }
  } catch {
    return openAppDetailsSettings();
  }
}

/** Opens system location master toggle settings (when GPS/Location switch itself is off). */
export async function openLocationSourceSettings(): Promise<boolean> {
  if (!isAndroid()) return openAppDetailsSettings();
  try {
    await IntentLauncher.startActivityAsync('android.settings.LOCATION_SOURCE_SETTINGS');
    return true;
  } catch {
    return openAppDetailsSettings();
  }
}

// ---------------------------------------------------------------------------
// Detailed 5-state inspection
// ---------------------------------------------------------------------------

export async function inspectPermission(
  rawKey: LegacyPermissionKey,
): Promise<PermissionCheckResult> {
  const key = normalizePermissionKey(rawKey);
  if (isWeb()) {
    return {
      key,
      status: 'unavailable',
      badge: 'Web 不支持',
      detail: '请在 Android 真机或开发版客户端中配置系统权限',
    };
  }

  const androidOnly: PermissionKey[] = [
    'battery',
    'notification_listener',
    'usage',
    'accessibility',
    'comms',
    'call_log',
  ];
  if (!isAndroid() && androidOnly.includes(key)) {
    return {
      key,
      status: 'unavailable',
      badge: '仅 Android',
      detail: '此能力依赖 Android 系统接口',
    };
  }

  try {
    switch (key) {
      case 'post_notifications': {
        const perm = await Notifications.getPermissionsAsync();
        if (perm.granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked =
          perm.canAskAgain === false ||
          (isAndroid() &&
            Number(Platform.Version) >= 33 &&
            (await detectBlockedRuntime(key, 'android.permission.POST_NOTIFICATIONS')));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '系统已禁止再次弹窗，请在系统通知页手动打开' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'location': {
        const [fg, bg, services] = await Promise.all([
          Location.getForegroundPermissionsAsync().catch(() => null),
          Location.getBackgroundPermissionsAsync().catch(() => null),
          Location.hasServicesEnabledAsync().catch(() => true),
        ]);
        const fgGranted = fg?.granted === true;
        const bgGranted = bg?.granted === true;

        if (fgGranted && bgGranted) {
          return {
            key,
            status: 'granted',
            badge: services ? '始终允许' : '定位开关已关',
            detail: services
              ? '前台定位与后台地理围栏均已就绪'
              : '已获权限，但手机「位置信息」系统总开关未打开',
            canAskAgain: true,
            meta: { foreground: true, background: true, servicesEnabled: services },
          };
        }
        if (fgGranted) {
          return {
            key,
            status: 'partial',
            badge: '仅使用时',
            detail: '前台定位可用；如需离家/到家后台自动感知，可升级为「始终允许」',
            canAskAgain: bg?.canAskAgain ?? true,
            meta: { foreground: true, background: false, servicesEnabled: services },
          };
        }
        const blocked =
          fg?.canAskAgain === false ||
          (await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页开启「位置信息」' : undefined,
          canAskAgain: !blocked,
          meta: { foreground: false, background: false, servicesEnabled: services },
        };
      }

      case 'calendar': {
        const perm = await Calendar.getCalendarPermissions();
        if (perm.granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked =
          perm.canAskAgain === false ||
          (await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.READ_CALENDAR));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页允许读取和写入日历' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'battery': {
        const exempt = await isIgnoringBatteryOptimizations();
        return {
          key,
          status: exempt ? 'granted' : 'denied',
          badge: exempt ? '不受限制' : '待开启',
          detail: exempt ? '已加入电池优化白名单' : '建议开启，防止后台连接与围栏被系统回收',
        };
      }

      case 'motion': {
        if (isAndroid() && Number(Platform.Version) < 29) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        if (!isAndroid()) {
          return { key, status: 'granted', badge: '系统托管', canAskAgain: true };
        }
        const granted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION,
        );
        if (granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked = await detectBlockedRuntime(
          key,
          PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION,
        );
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页允许「健身运动」权限' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'notification_listener': {
        const state = await getNotificationListenerState();
        const meta = {
          settingsEnabled: state.settingsEnabled ?? 'unknown',
          serviceBound: state.serviceBound ?? 'unknown',
          recentCount: state.recentCount ?? 'unknown',
          statusSource: state.statusSource,
        };
        if (state.settingsEnabled === false) {
          return {
            key,
            status: 'denied',
            badge: '需系统开启',
            detail: '需在系统「通知使用权」列表中开启 Muse',
            meta,
          };
        }
        if (state.settingsEnabled === null) {
          return {
            key,
            status: state.statusSource === 'unavailable' ? 'unavailable' : 'unknown',
            badge: '授权未知',
            detail: '当前环境无法确认通知使用权状态，请刷新或在 Android 开发版中查看',
            meta,
          };
        }
        if (state.serviceBound === null) {
          return {
            key,
            status: 'unknown',
            badge: '已授权 · 连接未知',
            detail: '系统已授权；当前版本无法确认通知服务的实际连接，刷新后仍未知可更新开发版再查看',
            meta,
          };
        }
        if (state.serviceBound === true) {
          return {
            key,
            status: 'granted',
            badge: '运行中',
            detail: state.recentCount === null
              ? '服务已连接 · 近期通知数量未知'
              : `服务已连接 · 当前缓存 ${state.recentCount} 条近期通知`,
            meta,
          };
        }
        return {
          key,
          status: 'partial',
          badge: '开关已开未连接',
          detail: '系统开关已开启但通知服务尚未绑定（可能被省电回收），可在系统页检查或关闭再重开一次',
          meta,
        };
      }

      case 'usage': {
        const enabled = await hasUsageAccess();
        return {
          key,
          status: enabled ? 'granted' : 'denied',
          badge: enabled ? '已开启' : '需系统开启',
          detail: enabled ? '可按需汇总今日应用使用时长' : '需在系统「使用情况访问」中开启 Muse',
        };
      }

      case 'contacts': {
        const perm = await Contacts.getPermissionsAsync();
        if (perm.granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked =
          perm.canAskAgain === false ||
          (await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.READ_CONTACTS));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页允许读取通讯录' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'microphone': {
        const perm = await getRecordingPermissionsAsync();
        if (perm.granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked =
          perm.canAskAgain === false ||
          (await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页允许使用麦克风' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'camera': {
        const perm = await ImagePicker.getCameraPermissionsAsync();
        if (perm.granted) {
          return { key, status: 'granted', badge: '已开启', canAskAgain: true };
        }
        const blocked =
          perm.canAskAgain === false ||
          (await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.CAMERA));
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页允许使用相机' : undefined,
          canAskAgain: !blocked,
        };
      }

      case 'accessibility': {
        const state = await getAccessibilityState();
        if (state.settingsEnabled && state.serviceConnected) {
          return {
            key,
            status: 'granted',
            badge: '已连接',
            detail: '无障碍服务实例已连接，跨 App 自动化引擎就绪',
            meta: { settingsEnabled: true, serviceConnected: true },
          };
        }
        if (state.settingsEnabled && !state.serviceConnected) {
          return {
            key,
            status: 'partial',
            badge: '未连接(需重开)',
            detail: '系统开关已开但无障碍服务未连接（可能被系统省电回收），请在无障碍设置里关闭再重新开启 Muse',
            meta: { settingsEnabled: true, serviceConnected: false },
          };
        }
        return {
          key,
          status: 'denied',
          badge: '需系统开启',
          detail: '需在系统「无障碍」列表中开启 Muse 自动化',
          meta: { settingsEnabled: false, serviceConnected: false },
        };
      }

      case 'comms': {
        const state = await getTelephonyPermissionState();
        if (state.sms && state.call) {
          return {
            key,
            status: 'granted',
            badge: '已开启',
            meta: { sms: true, call: true },
          };
        }
        if (state.sms || state.call) {
          return {
            key,
            status: 'partial',
            badge: state.sms ? '仅短信' : '仅拨号',
            detail: state.sms ? '短信直发已开，拨号将降级打开拨号盘预填' : '直接拨号已开，短信将降级打开短信页预填',
            meta: { sms: state.sms, call: state.call },
          };
        }
        const smsBlocked = await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.SEND_SMS);
        const callBlocked = await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.CALL_PHONE);
        const blocked = smsBlocked && callBlocked;
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked
            ? '请在系统权限页开启「短信」与「电话」；不开也可自动降级预填'
            : '未开启时会自动降级打开系统短信或拨号盘预填',
          canAskAgain: !blocked,
          meta: { sms: false, call: false },
        };
      }

      case 'call_log': {
        const [logGranted, stateGranted] = await Promise.all([
          PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALL_LOG),
          PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE),
        ]);
        if (logGranted && stateGranted) {
          return {
            key,
            status: 'granted',
            badge: '已开启',
            meta: { callLog: true, phoneState: true },
          };
        }
        if (logGranted || stateGranted) {
          return {
            key,
            status: 'partial',
            badge: stateGranted ? '仅静音门控' : '仅通话记录',
            detail: stateGranted
              ? '通话中勿扰已生效，尚未允许读取未接来电记录'
              : '可读取未接来电，建议补开电话状态以支持通话中自动勿扰',
            meta: { callLog: logGranted, phoneState: stateGranted },
          };
        }
        const logBlocked = await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.READ_CALL_LOG);
        const stateBlocked = await detectBlockedRuntime(key, PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
        const blocked = logBlocked && stateBlocked;
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页开启「通话记录」与「电话」' : undefined,
          canAskAgain: !blocked,
          meta: { callLog: false, phoneState: false },
        };
      }

      case 'photos': {
        const nativePhotos = await hasPhotoAccess();
        if (nativePhotos) {
          if (nativePhotos.granted) {
            return {
              key,
              status: 'granted',
              badge: '已开启',
              meta: { full: true, limited: false },
            };
          }
          if (nativePhotos.limited) {
            return {
              key,
              status: 'partial',
              badge: '仅所选照片',
              detail: '已授予部分照片读取权限，若要自动读取最新截图可在系统页改为「全部允许」',
              meta: { full: false, limited: true },
            };
          }
        } else if (isAndroid()) {
          const granted = await PermissionsAndroid.check(photoPermissionName() as never);
          if (granted) {
            return { key, status: 'granted', badge: '已开启', meta: { full: true, limited: false } };
          }
        } else {
          const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
          if (perm.granted) {
            return { key, status: 'granted', badge: '已开启', meta: { full: true, limited: false } };
          }
        }
        const blocked = await detectBlockedRuntime(key, photoPermissionName());
        return {
          key,
          status: blocked ? 'blocked' : 'denied',
          badge: blocked ? '需去设置' : '未开启',
          detail: blocked ? '请在系统权限页开启「照片和视频」读取权限' : undefined,
          canAskAgain: !blocked,
          meta: { full: false, limited: false },
        };
      }

      default:
        return { key, status: 'unavailable', badge: '未知' };
    }
  } catch {
    return { key, status: 'denied', badge: '未开启' };
  }
}

/** True when a permission is usable (`granted` or functional `partial`). */
export function isPermissionUsable(status: PermissionStatus): boolean {
  return status === 'granted' || status === 'partial';
}

/** Legacy boolean helper retained for callers that only need a yes/no check. */
export async function checkPermission(rawKey: LegacyPermissionKey): Promise<boolean> {
  const inspected = await inspectPermission(rawKey);
  return isPermissionUsable(inspected.status);
}

/** Inspects every permission in the catalog in parallel. */
export async function inspectAllPermissions(): Promise<Record<PermissionKey, PermissionCheckResult>> {
  const entries = await Promise.all(
    PERMISSION_CATALOG.map(async (meta) => [meta.key, await inspectPermission(meta.key)] as const),
  );
  return Object.fromEntries(entries) as Record<PermissionKey, PermissionCheckResult>;
}

/** Legacy boolean map helper. */
export async function checkAll(): Promise<Record<PermissionKey, boolean>> {
  const detailed = await inspectAllPermissions();
  return Object.fromEntries(
    Object.entries(detailed).map(([k, v]) => [k, isPermissionUsable(v.status)]),
  ) as Record<PermissionKey, boolean>;
}

/**
 * Compact capability summary pushed inside `LiveContextSnapshot` so `muse-bot`
 * knows upfront which phone tools can run instead of firing blind calls.
 */
export async function collectDevicePermissionSummary(): Promise<DevicePermissionSummary> {
  const all = await inspectAllPermissions();
  const locMeta = all.location.meta ?? {};
  const commsMeta = all.comms.meta ?? {};
  const callMeta = all.call_log.meta ?? {};
  const photoMeta = all.photos.meta ?? {};

  return {
    postNotifications: all.post_notifications.status === 'granted',
    location: locMeta.background
      ? 'always'
      : locMeta.foreground
        ? 'foreground'
        : 'denied',
    calendar: all.calendar.status === 'granted',
    batteryExempt: all.battery.status === 'granted',
    motion: all.motion.status === 'granted',
    health: all.motion.status === 'granted' ? 'granted' : 'denied',
    notificationListener: all.notification_listener.status === 'granted',
    usage: all.usage.status === 'granted',
    contacts: all.contacts.status === 'granted',
    microphone: all.microphone.status === 'granted',
    camera: all.camera.status === 'granted',
    accessibility: all.accessibility.status === 'granted',
    sms: Boolean(commsMeta.sms),
    call: Boolean(commsMeta.call),
    callLog: Boolean(callMeta.callLog),
    phoneState: Boolean(callMeta.phoneState),
    photos: photoMeta.full ? 'granted' : photoMeta.limited ? 'limited' : 'denied',
  };
}

// ---------------------------------------------------------------------------
// Clean, non-violent permission request engine
// ---------------------------------------------------------------------------

/**
 * Explicitly requests "Always Allow" background location AFTER foreground is granted.
 * Always called from a user-confirmed Primer / upgrade button — never ambushed.
 */
export async function requestBackgroundLocationUpgrade(): Promise<PermissionRequestOutcome> {
  const before = await inspectPermission('location');
  if (!before.meta?.foreground) {
    return requestPermission('location');
  }
  if (before.meta?.background) {
    return {
      key: 'location',
      ok: true,
      status: before.status,
      result: before,
      openedSettings: false,
      userDeclined: false,
      needsSettingsRedirect: false,
      message: '已拥有「始终允许」定位权限',
    };
  }

  try {
    const bg = await Location.requestBackgroundPermissionsAsync();
    const after = await inspectPermission('location');
    if (bg.granted || after.meta?.background) {
      await applyGrantToSensing('location');
      return {
        key: 'location',
        ok: true,
        status: after.status,
        result: after,
        openedSettings: false,
        userDeclined: false,
        needsSettingsRedirect: false,
        message: '已升级为「始终允许」，地理围栏与移动感知已就绪',
      };
    }
    return {
      key: 'location',
      ok: false,
      status: after.status,
      result: after,
      openedSettings: false,
      userDeclined: true,
      needsSettingsRedirect: bg.canAskAgain === false,
      message: '未开启「始终允许」，前台定位仍可正常使用',
    };
  } catch {
    const opened = await openPermissionSystemSettings('location');
    const after = await inspectPermission('location');
    return {
      key: 'location',
      ok: false,
      status: after.status,
      result: after,
      openedSettings: opened,
      userDeclined: false,
      needsSettingsRedirect: false,
    };
  }
}

/**
 * Requests a single permission cleanly without brute-force redirects on first refusal.
 *
 * - Runtime grants show the OS dialog. If the user taps Deny, we return
 *   `userDeclined: true` and let the caller show gentle feedback instead of
 *   kicking them out to Android App Info.
 * - If the OS has permanently suppressed the dialog (`blocked`), we set
 *   `needsSettingsRedirect: true` (or open settings only if `allowSettingsFallback: true`).
 * - Special Android accesses (accessibility, notification listener, usage,
 *   battery, health) open their dedicated system screen.
 */
export async function requestPermission(
  rawKey: LegacyPermissionKey,
  options: { allowSettingsFallback?: boolean } = {},
): Promise<PermissionRequestOutcome> {
  const key = normalizePermissionKey(rawKey);
  const current = await inspectPermission(key);

  if (current.status === 'unavailable') {
    return {
      key,
      ok: false,
      status: 'unavailable',
      result: current,
      openedSettings: false,
      userDeclined: false,
      needsSettingsRedirect: false,
      message: current.detail ?? '当前设备不支持此权限',
    };
  }

  if (current.status === 'granted') {
    await applyGrantToSensing(key);
    return {
      key,
      ok: true,
      status: 'granted',
      result: current,
      openedSettings: false,
      userDeclined: false,
      needsSettingsRedirect: false,
    };
  }

  const meta = PERMISSION_BY_KEY[key];

  // Special accesses always require their system screen.
  if (meta.kind === 'settings') {
    const opened = await openPermissionSystemSettings(key);
    const after = await inspectPermission(key);
    if (isPermissionUsable(after.status)) {
      await applyGrantToSensing(key);
    }
    return {
      key,
      ok: isPermissionUsable(after.status),
      status: after.status,
      result: after,
      openedSettings: opened && !isPermissionUsable(after.status),
      userDeclined: false,
      needsSettingsRedirect: false,
    };
  }

  // Already permanently denied on Android: don't silently no-op!
  if (current.status === 'blocked') {
    if (options.allowSettingsFallback) {
      const opened = await openPermissionSystemSettings(key);
      const after = await inspectPermission(key);
      if (isPermissionUsable(after.status)) await applyGrantToSensing(key);
      return {
        key,
        ok: isPermissionUsable(after.status),
        status: after.status,
        result: after,
        openedSettings: opened && !isPermissionUsable(after.status),
        userDeclined: false,
        needsSettingsRedirect: !opened,
      };
    }
    return {
      key,
      ok: false,
      status: 'blocked',
      result: current,
      openedSettings: false,
      userDeclined: false,
      needsSettingsRedirect: true,
      message: current.detail ?? '该权限已被系统拦截弹窗，请前往系统设置手动开启',
    };
  }

  // Runtime permission request.
  markAsked(key);
  try {
    switch (key) {
      case 'post_notifications': {
        const res = await enableNotifications();
        const after = await inspectPermission(key);
        return {
          key,
          ok: res.granted || after.status === 'granted',
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !res.granted && after.status !== 'granted',
          needsSettingsRedirect: after.status === 'blocked',
          message: res.pushError,
        };
      }

      case 'location': {
        // Foreground only here — background "Always Allow" is a deliberate step 2
        // triggered from the Primer / Upgrade action, never ambushed right after.
        const fg = await Location.requestForegroundPermissionsAsync();
        const after = await inspectPermission(key);
        const ok = fg.granted || isPermissionUsable(after.status);
        if (ok) await applyGrantToSensing(key);
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (fg.canAskAgain === false || after.status === 'blocked'),
        };
      }

      case 'calendar': {
        const res = await Calendar.requestCalendarPermissions();
        const after = await inspectPermission(key);
        const ok = res.granted || after.status === 'granted';
        if (ok) await applyGrantToSensing(key);
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (res.canAskAgain === false || after.status === 'blocked'),
        };
      }

      case 'motion': {
        if (isAndroid() && Number(Platform.Version) >= 29) {
          const res = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION,
          );
          const after = await inspectPermission(key);
          const ok = res === PermissionsAndroid.RESULTS.GRANTED || after.status === 'granted';
          if (ok) await applyGrantToSensing(key);
          return {
            key,
            ok,
            status: after.status,
            result: after,
            openedSettings: false,
            userDeclined: !ok,
            needsSettingsRedirect:
              !ok && (res === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN || after.status === 'blocked'),
          };
        }
        const after = await inspectPermission(key);
        await applyGrantToSensing(key);
        return {
          key,
          ok: true,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: false,
          needsSettingsRedirect: false,
        };
      }

      case 'contacts': {
        const res = await Contacts.requestPermissionsAsync();
        const after = await inspectPermission(key);
        const ok = res.granted || after.status === 'granted';
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (res.canAskAgain === false || after.status === 'blocked'),
        };
      }

      case 'microphone': {
        const res = await requestRecordingPermissionsAsync();
        const after = await inspectPermission(key);
        const ok = res.granted || after.status === 'granted';
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (res.canAskAgain === false || after.status === 'blocked'),
        };
      }

      case 'camera': {
        const res = await ImagePicker.requestCameraPermissionsAsync();
        const after = await inspectPermission(key);
        const ok = res.granted || after.status === 'granted';
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (res.canAskAgain === false || after.status === 'blocked'),
        };
      }

      case 'comms': {
        // READ_SMS rides along in the same OS dialog (same permission group):
        // it powers local parcel/bill/travel extraction. A denial here does not
        // fail the card — sending/calling still works, SMS sensing just stays off.
        const res = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.SEND_SMS,
          PermissionsAndroid.PERMISSIONS.CALL_PHONE,
          PermissionsAndroid.PERMISSIONS.READ_SMS,
        ]);
        const after = await inspectPermission(key);
        const ok = isPermissionUsable(after.status);
        const neverAsk =
          res[PermissionsAndroid.PERMISSIONS.SEND_SMS] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN &&
          res[PermissionsAndroid.PERMISSIONS.CALL_PHONE] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (neverAsk || after.status === 'blocked'),
        };
      }

      case 'call_log': {
        const res = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
          PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
        ]);
        const after = await inspectPermission(key);
        const ok = isPermissionUsable(after.status);
        if (ok) await restartCallStateObserver();
        const neverAsk =
          res[PermissionsAndroid.PERMISSIONS.READ_CALL_LOG] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN &&
          res[PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (neverAsk || after.status === 'blocked'),
        };
      }

      case 'photos': {
        if (isAndroid()) {
          const targets =
            Number(Platform.Version) >= 34
              ? [
                  'android.permission.READ_MEDIA_IMAGES',
                  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
                ]
              : [photoPermissionName()];
          const res = await PermissionsAndroid.requestMultiple(targets as never);
          const after = await inspectPermission(key);
          const ok = isPermissionUsable(after.status);
          const neverAsk =
            res[photoPermissionName() as keyof typeof res] ===
            PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
          return {
            key,
            ok,
            status: after.status,
            result: after,
            openedSettings: false,
            userDeclined: !ok,
            needsSettingsRedirect: !ok && (neverAsk || after.status === 'blocked'),
          };
        }
        const res = await ImagePicker.requestMediaLibraryPermissionsAsync();
        const after = await inspectPermission(key);
        const ok = res.granted || isPermissionUsable(after.status);
        return {
          key,
          ok,
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: !ok,
          needsSettingsRedirect: !ok && (res.canAskAgain === false || after.status === 'blocked'),
        };
      }

      default: {
        const after = await inspectPermission(key);
        return {
          key,
          ok: isPermissionUsable(after.status),
          status: after.status,
          result: after,
          openedSettings: false,
          userDeclined: false,
          needsSettingsRedirect: false,
        };
      }
    }
  } catch (error) {
    const after = await inspectPermission(key);
    return {
      key,
      ok: isPermissionUsable(after.status),
      status: after.status,
      result: after,
      openedSettings: false,
      userDeclined: false,
      needsSettingsRedirect: after.status === 'blocked',
      message: error instanceof Error ? error.message : '请求权限失败',
    };
  }
}

/**
 * Mirrors a newly granted OS permission into the in-app sensing store and
 * refreshes the live snapshot immediately so cloud + UI stay in lockstep.
 */
export async function applyGrantToSensing(rawKey: LegacyPermissionKey): Promise<void> {
  const key = normalizePermissionKey(rawKey);
  const store = useContextStore.getState();

  if (key === 'location') {
    if (store.settings.locationPrecision === 'off') {
      store.setSettings({ locationPrecision: 'exact' });
    }
    // Kick off a fresh snapshot + native watcher immediately so the user sees
    // their real position within seconds of granting permission.
    void syncDeviceSnapshot().catch(() => undefined);
    return;
  }
  if (key === 'calendar') {
    store.setSettings({ calendar: true });
    void syncDeviceSnapshot().catch(() => undefined);
    return;
  }
  if (key === 'motion') {
    store.setSettings({ motion: true });
    void syncDeviceSnapshot().catch(() => undefined);
    return;
  }
  if (key === 'call_log') {
    await restartCallStateObserver();
    void syncDeviceSnapshot().catch(() => undefined);
  }
}

export type PermissionLiveProof = {
  key: PermissionKey;
  ok: boolean;
  checkedAt: string;
  summary: string;
  detail?: string;
};

/**
 * Performs a real, read-only OS / hardware / data probe for a permission so
 * the user can verify with concrete evidence that Android actually granted it.
 */
export async function verifyPermissionLive(
  rawKey: LegacyPermissionKey,
): Promise<PermissionLiveProof> {
  const key = normalizePermissionKey(rawKey);
  const checkedAt = new Date().toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  if (isWeb()) {
    return { key, ok: false, checkedAt, summary: 'Web 预览环境不支持系统权限实测' };
  }

  try {
    switch (key) {
      case 'post_notifications': {
        const perm = await Notifications.getPermissionsAsync();
        const channels = isAndroid()
          ? await Notifications.getNotificationChannelsAsync().catch(() => [])
          : [];
        return {
          key,
          ok: perm.granted,
          checkedAt,
          summary: perm.granted
            ? `系统放行 · 已注册 ${channels.length} 个通知通道`
            : `系统未放行 (status=${perm.status})`,
        };
      }

      case 'location': {
        const [providers, fix] = await Promise.all([
          getLocationProvidersState(),
          getNativeLastKnownLocation(24 * 60 * 60_000),
        ]);
        if (!providers) {
          const perm = await inspectPermission('location');
          return { key, ok: isPermissionUsable(perm.status), checkedAt, summary: perm.badge };
        }
        const ok = providers.fineGranted || providers.coarseGranted;
        const coordText =
          fix?.ok && fix.lat !== undefined && fix.lng !== undefined
            ? `最近坐标 ${fix.lat.toFixed(3)},${fix.lng.toFixed(3)} (${fix.provider ?? 'native'})`
            : '尚无最近定位缓存';
        return {
          key,
          ok: ok && providers.servicesEnabled,
          checkedAt,
          summary: ok
            ? `GPS=${providers.gpsEnabled ? '开' : '关'} · 后台=${providers.backgroundGranted ? '是' : '否'} · ${coordText}`
            : '系统未授予位置权限',
        };
      }

      case 'calendar': {
        const perm = await Calendar.getCalendarPermissions();
        if (!perm.granted) {
          return { key, ok: false, checkedAt, summary: '系统日历权限未授权' };
        }
        const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
        const now = new Date();
        const end = new Date(now.getTime() + 7 * 864e5);
        const events = (
          await Promise.all(calendars.slice(0, 6).map((cal) => cal.listEvents(now, end).catch(() => [])))
        ).flat();
        return {
          key,
          ok: true,
          checkedAt,
          summary: `已读取 ${calendars.length} 个日历 · 未来 7 天 ${events.length} 条日程`,
        };
      }

      case 'battery': {
        const [exempt, fgRunning, dev] = await Promise.all([
          isIgnoringBatteryOptimizations(),
          isForegroundServiceRunning(),
          readDeviceStatus(),
        ]);
        const pct = Math.round((dev.batteryLevel ?? 0) * 100);
        return {
          key,
          ok: exempt,
          checkedAt,
          summary: exempt
            ? `电池白名单已生效 · 电量 ${pct}% · 守护服务${fgRunning ? '运行中' : '待机'}`
            : `未加入白名单 · 电量 ${pct}%`,
        };
      }

      case 'motion': {
        const [snap, daily] = await Promise.all([
          getNativeMotionSnapshot(),
          Promise.resolve(getDailyMotionState()),
        ]);
        if (!snap) {
          return { key, ok: false, checkedAt, summary: '原生传感器模块未就绪' };
        }
        return {
          key,
          ok: snap.permissionGranted,
          checkedAt,
          summary: snap.permissionGranted
            ? `计步器=${snap.hasStepCounter ? '支持' : '无'} · 今日 ${daily.todaySteps} 步 · ${snap.inferredActivity} · 心率传感=${snap.hasHeartRateSensor ? '有' : '无'}`
            : '系统健身运动权限未授予',
        };
      }

      case 'notification_listener': {
        const st = await getNotificationListenerState();
        const ok = st.settingsEnabled === true && st.serviceBound === true;
        return {
          key,
          ok,
          checkedAt,
          summary: ok
            ? `服务已绑定 · 缓存 ${st.recentCount ?? '未知'} 条 / 可回复 ${st.replyableCount ?? '未知'} 条${st.latestApp ? ` · 最近 ${st.latestApp}` : ''}`
            : st.settingsEnabled === false
              ? '通知使用权未开启'
              : st.settingsEnabled === null
                ? '通知使用权状态未知，无法确认服务是否连接'
                : st.serviceBound === null
                  ? '通知使用权已授权 · 服务连接状态未知'
                  : '系统开关已开，但通知服务未连接，可在系统页检查',
        };
      }

      case 'usage': {
        const granted = await hasUsageAccess();
        if (!granted) {
          return { key, ok: false, checkedAt, summary: 'AppOps 使用统计权限未开启' };
        }
        const rows = await getUsageSummary('today');
        const top = rows
          .slice(0, 2)
          .map((r) => `${r.label} ${r.minutes}分`)
          .join('、');
        return {
          key,
          ok: true,
          checkedAt,
          summary: rows.length > 0 ? `实测可读 · 今日 ${top}` : '已授权 · 今日暂无前台使用记录',
        };
      }

      case 'contacts': {
        const perm = await Contacts.getPermissionsAsync();
        if (!perm.granted) {
          return { key, ok: false, checkedAt, summary: '系统通讯录权限未授权' };
        }
        const sample = await Contacts.Contact.getAllDetails([Contacts.ContactField.FULL_NAME], {
          limit: 5,
        });
        return {
          key,
          ok: true,
          checkedAt,
          summary: `实测可读通讯录 · 抽样命中 ${sample.length} 条记录`,
        };
      }

      case 'microphone': {
        const [perm, wake] = await Promise.all([getRecordingPermissionsAsync(), getWakeWordState()]);
        return {
          key,
          ok: perm.granted,
          checkedAt,
          summary: perm.granted
            ? `麦克风已放行 · 唤醒监听${wake.running ? '运行中' : '未开启'}`
            : '麦克风权限未授权',
        };
      }

      case 'camera': {
        const perm = await ImagePicker.getCameraPermissionsAsync();
        return {
          key,
          ok: perm.granted,
          checkedAt,
          summary: perm.granted ? '系统相机权限已放行' : '系统相机权限未授权',
        };
      }

      case 'accessibility': {
        const st = await getAccessibilityState();
        if (!st.serviceConnected) {
          return {
            key,
            ok: false,
            checkedAt,
            summary: st.settingsEnabled
              ? '警告：系统开关是开的，但后台服务实例为 null（未真正连接）！请在无障碍设置里关闭再重开'
              : '无障碍服务未开启',
          };
        }
        const tree = await readUiTree();
        return {
          key,
          ok: true,
          checkedAt,
          summary: tree
            ? `服务已连接 · 实测读到前台 ${tree.packageName} (${tree.nodes.length} 个控件)`
            : `服务已连接 (activePackage=${st.activePackage ?? '当前窗口受保护'})`,
        };
      }

      case 'comms': {
        const st = await getTelephonyPermissionState();
        return {
          key,
          ok: st.sms || st.call,
          checkedAt,
          summary: `直接发短信=${st.sms ? '已开' : '未开'} · 直接拨号=${st.call ? '已开' : '未开'}`,
        };
      }

      case 'call_log': {
        const [logRes, callState] = await Promise.all([readCallLog(3, false), getCallState()]);
        return {
          key,
          ok: logRes.ok,
          checkedAt,
          summary: logRes.ok
            ? `实测读到近期 ${logRes.items.length} 条通话 · 通话中=${callState.inCall ? '是' : '否'}`
            : logRes.message ?? '通话记录权限未授权',
        };
      }

      case 'photos': {
        const photo = await hasPhotoAccess();
        const ok = Boolean(photo?.granted || photo?.limited);
        return {
          key,
          ok,
          checkedAt,
          summary: photo?.granted
            ? '完整相册读取已授权（可自动识别最新截图）'
            : photo?.limited
              ? '已授权部分所选照片'
              : '照片读取权限未授权',
        };
      }

      default:
        return { key, ok: false, checkedAt, summary: '未知权限' };
    }
  } catch (error) {
    return {
      key,
      ok: false,
      checkedAt,
      summary: error instanceof Error ? error.message : '实测失败',
    };
  }
}

/**
 * Returns the list of ungranted permissions in guided wizard order, excluding
 * anything the user explicitly skipped during this session or unsupported items.
 */
export async function listPendingWizardKeys(
  skipSet: ReadonlySet<PermissionKey> = new Set(),
  subset: PermissionKey[] = WIZARD_ORDER,
): Promise<PermissionKey[]> {
  const all = await inspectAllPermissions();
  return subset.filter((key) => {
    if (skipSet.has(key)) return false;
    const status = all[key]?.status;
    return status === 'denied' || status === 'blocked' || status === 'unknown' || (key === 'location' && status === 'partial');
  });
}
