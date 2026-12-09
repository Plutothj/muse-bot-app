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

export type HealthConnectStatusPayload = {
  available: boolean;
  status: 'granted' | 'partial' | 'denied' | 'unavailable' | 'update_required';
  granted: string[];
  required: string[];
  missing: string[];
  hasAll: boolean;
  hasAny: boolean;
};

type MuseAndroidAgentEvents = {
  onNativeLocationUpdate: (fix: NativeLocationFix) => void;
};

declare class MuseAndroidAgentModule extends NativeModule<MuseAndroidAgentEvents> {
  hasNotificationAccess(): Promise<boolean>;
  listReplyableNotifications(): Promise<ReplyableNotification[]>;
  listRecentNotifications(): Promise<RecentNotification[]>;
  replyToNotification(key: string, text: string): Promise<boolean>;
  hasUsageAccess(): Promise<boolean>;
  getUsageSummary(range: string): Promise<UsageEntry[]>;
  hasAccessibilityEnabled(): Promise<boolean>;
  readUiTree(): Promise<UiTree | null>;
  runPhoneUseActions(actions: unknown[]): Promise<{ ok: boolean; steps: number }>;
  stopPhoneUse(): Promise<void>;
  recognizeTextFromUri(uri: string): Promise<{ ok: boolean; text?: string; blocks?: number; message?: string }>;
  isHealthConnectAvailable(): Promise<boolean>;
  hasHealthConnectPermissions(): Promise<boolean>;
  getHealthConnectStatus(): Promise<HealthConnectStatusPayload>;
  requestHealthPermissions(): Promise<boolean>;
  hasPhotoAccess(): Promise<{ granted: boolean; limited: boolean }>;
  shouldShowPermissionRationale(permission: string): Promise<boolean>;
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
}

const MuseAndroidAgent = requireOptionalNativeModule<MuseAndroidAgentModule>('MuseAndroidAgent');

export default MuseAndroidAgent;
