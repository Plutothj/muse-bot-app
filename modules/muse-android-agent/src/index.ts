import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export type ReplyableNotification = {
  key: string;
  sender: string;
  app: string;
  preview: string;
  canReply: boolean;
};

export type RecentNotification = {
  key: string;
  app: string;
  title: string;
  text: string;
  /** Epoch millis from StatusBarNotification.postTime. */
  postedAt: number;
};

export type UsageEntry = { packageName: string; label: string; minutes: number };

export type UiTree = { packageName: string; screenHash: string; nodes: unknown[] };

export type NativeLocationFix = {
  ok: boolean;
  code?: string;
  message?: string;
  lat?: number;
  lng?: number;
  accuracy?: number | null;
  timestamp?: number;
  ageMs?: number;
  provider?: string;
  source?: 'native_live' | 'last_known' | 'native_watch';
  providers?: string[];
};

export type NativeLocationProvidersState = {
  servicesEnabled: boolean;
  gpsEnabled: boolean;
  networkEnabled: boolean;
  fusedEnabled: boolean;
  passiveEnabled: boolean;
  fineGranted: boolean;
  coarseGranted: boolean;
  backgroundGranted: boolean;
  watching: boolean;
};

export type AccessibilityStatePayload = {
  settingsEnabled: boolean;
  serviceConnected: boolean;
  activePackage?: string | null;
};

export type NotificationListenerStatePayload = {
  settingsEnabled: boolean;
  serviceBound: boolean;
  recentCount: number;
  replyableCount: number;
  latestApp?: string | null;
  latestPostedAt?: number | null;
};

export type AlarmResultPayload = {
  ok: boolean;
  hour?: number;
  minute?: number;
  durationSec?: number;
  label?: string;
  message?: string;
};

export type NextAlarmPayload = {
  ok: boolean;
  hasAlarm: boolean;
  triggerTimeMs?: number;
  triggerTimeIso?: string;
  sourcePackage?: string | null;
  message?: string;
};

type MuseAndroidAgentEvents = {
  onNativeLocationUpdate: (fix: NativeLocationFix) => void;
};

declare class MuseAndroidAgentModule extends NativeModule<MuseAndroidAgentEvents> {
  hasNotificationAccess(): Promise<boolean>;
  getNotificationListenerState(): Promise<NotificationListenerStatePayload>;
  listReplyableNotifications(): Promise<ReplyableNotification[]>;
  listRecentNotifications(): Promise<RecentNotification[]>;
  replyToNotification(key: string, text: string): Promise<boolean>;
  hasUsageAccess(): Promise<boolean>;
  getUsageSummary(range: string): Promise<UsageEntry[]>;
  hasAccessibilityEnabled(): Promise<boolean>;
  getAccessibilityState(): Promise<AccessibilityStatePayload>;
  readUiTree(): Promise<UiTree | null>;
  runPhoneUseActions(actions: unknown[]): Promise<{
    ok: boolean;
    steps: number;
    reason?: string;
    afterScreen?: UiTree | null;
  }>;
  stopPhoneUse(): Promise<void>;
  endPhoneUseSession(returnToApp?: boolean): Promise<void>;
  setAlarm(hour: number, minute: number, label?: string | null, skipUi?: boolean): Promise<AlarmResultPayload>;
  setTimer(durationSec: number, label?: string | null, skipUi?: boolean): Promise<AlarmResultPayload>;
  getNextAlarm(): Promise<NextAlarmPayload>;
  openAlarmClock(): Promise<{ ok: boolean; message?: string }>;
  recognizeTextFromUri(uri: string): Promise<{ ok: boolean; text?: string; blocks?: number; message?: string }>;
  hasPhotoAccess(): Promise<{ granted: boolean; limited: boolean }>;
  shouldShowPermissionRationale(permission: string): Promise<boolean | null>;
  restartCallStateObserver(): Promise<boolean>;
  getLocationProvidersState(): Promise<NativeLocationProvidersState>;
  getNativeLastKnownLocation(maxAgeMs?: number): Promise<NativeLocationFix | null>;
  getNativeFreshLocation(timeoutMs?: number): Promise<NativeLocationFix>;
  reverseGeocodeNative(lat: number, lng: number): Promise<{
    found: boolean;
    city?: string;
    district?: string;
    address?: string;
    poiName?: string;
  } | null>;
  startNativeLocationWatch(minDistanceMeters?: number, minTimeMs?: number): Promise<boolean>;
  stopNativeLocationWatch(): Promise<boolean>;
  startNativeMotionMonitor(): Promise<boolean>;
  stopNativeMotionMonitor(): Promise<boolean>;
  getNativeMotionSnapshot(): Promise<{
    hasStepCounter: boolean;
    hasSignificantMotion: boolean;
    hasAccelerometer: boolean;
    hasHeartRateSensor?: boolean;
    permissionGranted: boolean;
    bodySensorsGranted?: boolean;
    monitoring: boolean;
    totalStepsSinceBoot: number | null;
    uptimeMs: number;
    cadencePerMin: number;
    inferredActivity: 'stationary' | 'walking' | 'running';
    lastStepAt: number | null;
    lastSignificantMotionAt: number | null;
    audioOutput: 'speaker' | 'headphones' | 'bluetooth' | 'car_bluetooth';
    screenInteractive: boolean;
  }>;
  sampleForegroundPosture(): Promise<{
    ok: boolean;
    posture: 'desk_still' | 'handheld_still' | 'handheld_active' | 'moving_rhythmic' | 'screen_off' | 'unavailable' | 'insufficient_samples' | 'unknown';
    stdDev?: number;
    flatOnSurface?: boolean;
    sampleCount?: number;
  }>;
  sampleHeartRate(): Promise<{ ok: boolean; bpm?: number; reason?: string }>;
  getDeviceComputeHealth(): Promise<{
    totalRamMb: number;
    availableRamMb: number;
    lowMemory: boolean;
    batteryLevel: number;
    isCharging: boolean;
    batteryTempC: number | null;
    freeStorageMb: number;
  }>;
  sha256File(rawPath: string): Promise<{
    ok: boolean;
    sha256?: string;
    sizeBytes?: number;
    error?: string;
  }>;
}

const MuseAndroidAgent = requireOptionalNativeModule<MuseAndroidAgentModule>('MuseAndroidAgent');

export default MuseAndroidAgent;
