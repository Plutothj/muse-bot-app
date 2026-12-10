import { Platform } from 'react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';

/**
 * Bridge to the optional native module `muse-android-agent`.
 *
 * The notification-reply and usage-stats features require Android-only APIs
 * (`NotificationListenerService` with RemoteInput, `UsageStatsManager`) that
 * have no Expo SDK equivalent, so they live in a local Expo module. When the
 * module is absent (Expo Go / iOS / web), every call degrades to a clear
 * "unsupported" result instead of crashing.
 */

type NativeAgent = {
  hasNotificationAccess?: () => Promise<boolean>;
  getNotificationListenerState?: () => Promise<unknown>;
  listReplyableNotifications?: () => Promise<
    Array<{ key: string; sender: string; app: string; preview: string; canReply: boolean }>
  >;
  listRecentNotifications?: () => Promise<
    Array<{
      key: string;
      app: string;
      title: string;
      text: string;
      postedAt: number;
      /** Sticky / foreground-service notices are not actionable tasks. */
      ongoing?: boolean;
    }>
  >;
  replyToNotification?: (key: string, text: string) => Promise<boolean>;
  hasUsageAccess?: () => Promise<boolean>;
  getUsageSummary?: (range: 'today' | 'last_24h') => Promise<
    Array<{ packageName: string; label: string; minutes: number }>
  >;
  hasAccessibilityEnabled?: () => Promise<boolean>;
  getAccessibilityState?: () => Promise<AccessibilityState>;
  readUiTree?: () => Promise<{ packageName: string; screenHash: string; nodes: unknown[] } | null>;
  runPhoneUseActions?: (actions: unknown[]) => Promise<{
    ok: boolean;
    steps: number;
    reason?: string;
    afterScreen?: { packageName: string; screenHash: string; nodes: unknown[] } | null;
  }>;
  stopPhoneUse?: () => Promise<void>;
  endPhoneUseSession?: (returnToApp?: boolean) => Promise<void>;
  setAlarm?: (hour: number, minute: number, label?: string | null, skipUi?: boolean) => Promise<NativeAlarmResult>;
  setTimer?: (durationSec: number, label?: string | null, skipUi?: boolean) => Promise<NativeAlarmResult>;
  getNextAlarm?: () => Promise<NextNativeAlarm>;
  openAlarmClock?: () => Promise<{ ok: boolean; message?: string }>;
  sampleHeartRate?: () => Promise<{ ok: boolean; bpm?: number; reason?: string }>;
  isAssistantRoleHeld?: () => Promise<boolean>;
  requestAssistantRole?: () => Promise<boolean>;
  hasWakeWordModel?: () => Promise<boolean>;
  startWakeWord?: () => Promise<boolean>;
  stopWakeWord?: () => Promise<boolean>;
  getWakeWordState?: () => Promise<{
    running: boolean;
    lastKeyword: string | null;
    lastDetectedAt: number;
    error: string | null;
    hasModel: boolean;
  }>;
  getCallState?: () => Promise<{ inCall: boolean; ringing: boolean; lastCallEndedAt: number }>;
  getLastCallPeer?: () => Promise<{ peer: string | null; known: boolean }>;
  isIgnoringBatteryOptimizations?: () => Promise<boolean>;
  sendSms?: (
    phoneNumber: string,
    body: string,
    subscriptionId?: number,
  ) => Promise<Record<string, unknown>>;
  placeCall?: (
    phoneNumber: string,
    mode: string,
    speakerphone?: boolean,
  ) => Promise<Record<string, unknown>>;
  getTelephonyPermissionState?: () => Promise<{ sms: boolean; call: boolean }>;
  /** Non-OTP inbox messages; OTP bodies are filtered inside Kotlin. */
  readRecentSms?: (
    limit?: number | null,
    sinceMs?: number | null,
  ) => Promise<{ ok: boolean; items: SmsInboxItem[]; message?: string }>;
  hasReadSmsPermission?: () => Promise<boolean>;
  startForegroundService?: (title?: string, text?: string) => Promise<boolean>;
  stopForegroundService?: () => Promise<boolean>;
  isForegroundServiceRunning?: () => Promise<boolean>;
  hasPhotoAccess?: () => Promise<{ granted: boolean; limited: boolean }>;
  shouldShowPermissionRationale?: (permission: string) => Promise<boolean | null>;
  restartCallStateObserver?: () => Promise<boolean>;
  getLocationProvidersState?: () => Promise<NativeLocationProvidersState>;
  getNativeLastKnownLocation?: (maxAgeMs?: number) => Promise<NativeLocationFix | null>;
  getNativeFreshLocation?: (timeoutMs?: number) => Promise<NativeLocationFix>;
  reverseGeocodeNative?: (
    lat: number,
    lng: number,
  ) => Promise<{
    found: boolean;
    city?: string;
    district?: string;
    address?: string;
    poiName?: string;
  } | null>;
  startNativeLocationWatch?: (minDistanceMeters?: number, minTimeMs?: number) => Promise<boolean>;
  stopNativeLocationWatch?: () => Promise<boolean>;
  addListener?: (
    eventName: 'onNativeLocationUpdate',
    listener: (fix: NativeLocationFix) => void,
  ) => { remove: () => void };
};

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

export type AccessibilityState = {
  settingsEnabled: boolean;
  serviceConnected: boolean;
  activePackage?: string | null;
};

export type NotificationListenerState = {
  /** null means this build could not observe the system permission. */
  settingsEnabled: boolean | null;
  /** Only the native listener can confirm binding; authorization is not proof. */
  serviceBound: boolean | null;
  /** Current process cache, not lifetime receipts, local records or uploads. */
  recentCount: number | null;
  replyableCount: number | null;
  latestApp: string | null;
  /** Notification post time, not extraction or upload time. */
  latestPostedAt: number | null;
  statusSource: 'native' | 'legacy' | 'unavailable' | 'error';
};

export type NativeAlarmResult = {
  ok: boolean;
  hour?: number;
  minute?: number;
  durationSec?: number;
  label?: string;
  message?: string;
};

export type NextNativeAlarm = {
  ok: boolean;
  hasAlarm: boolean;
  triggerTimeMs?: number;
  triggerTimeIso?: string;
  sourcePackage?: string | null;
  message?: string;
};

function loadNativeAgent(): NativeAgent | null {
  if (Platform.OS !== 'android') return null;
  try {
    // Resolved lazily so web/iOS bundles never try to load a native module.
    // Path is relative to this file: src/services/device → ../../../modules.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('../../../modules/muse-android-agent/src');
    // An optional module exports default=null in Expo Go. Do not mistake the
    // containing ES module namespace for an available native implementation.
    return ((mod && 'default' in mod ? mod.default : mod) ?? null) as NativeAgent | null;
  } catch {
    return null;
  }
}

export const nativeAgentAvailable = (): boolean => loadNativeAgent() !== null;

export type ReplyableNotification = {
  key: string;
  sender: string;
  app: string;
  preview: string;
  canReply: boolean;
};

export async function hasNotificationAccess(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.hasNotificationAccess) return false;
  try {
    return await agent.hasNotificationAccess();
  } catch {
    return false;
  }
}

function observedBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function observedCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * A read-only snapshot. Older binaries may expose authorization alone; neither
 * that grant nor a failed query establishes a connection or an empty cache.
 */
export async function getNotificationListenerState(): Promise<NotificationListenerState> {
  const agent = loadNativeAgent();
  let statusSource: NotificationListenerState['statusSource'] = agent ? 'legacy' : 'unavailable';
  if (agent?.getNotificationListenerState) {
    try {
      const raw = await agent.getNotificationListenerState();
      if (!raw || typeof raw !== 'object') throw new Error('Invalid notification listener state');
      const state = raw as Record<string, unknown>;
      const postedAt = observedCount(state.latestPostedAt);
      return {
        settingsEnabled: observedBoolean(state.settingsEnabled),
        serviceBound: observedBoolean(state.serviceBound),
        recentCount: observedCount(state.recentCount),
        replyableCount: observedCount(state.replyableCount),
        latestApp: typeof state.latestApp === 'string' && state.latestApp ? state.latestApp : null,
        latestPostedAt: postedAt !== null && postedAt > 0 && postedAt <= 8.64e15 ? postedAt : null,
        statusSource: 'native',
      };
    } catch {
      statusSource = 'error';
    }
  }

  let settingsEnabled: boolean | null = null;
  try {
    if (agent?.hasNotificationAccess) {
      settingsEnabled = observedBoolean(await agent.hasNotificationAccess());
    }
  } catch {
    // Keep unknown distinct from an observed denial.
  }
  return {
    settingsEnabled,
    serviceBound: null,
    recentCount: null,
    replyableCount: null,
    latestApp: null,
    latestPostedAt: null,
    statusSource,
  };
}

export async function listReplyableNotifications(): Promise<ReplyableNotification[]> {
  const agent = loadNativeAgent();
  if (!agent?.listReplyableNotifications) return [];
  try {
    return await agent.listReplyableNotifications();
  } catch {
    return [];
  }
}

export type RecentNotification = {
  key: string;
  app: string;
  title: string;
  text: string;
  postedAt: number;
  ongoing?: boolean;
};

/** Recent notifications for the local L0 extractor. Never uploaded as-is. */
export async function listRecentNotifications(): Promise<RecentNotification[]> {
  const agent = loadNativeAgent();
  if (!agent?.listRecentNotifications) return [];
  try {
    return await agent.listRecentNotifications();
  } catch {
    return [];
  }
}

/**
 * Sends a reply through the cached RemoteInput action so the target app never
 * opens. Callers MUST have rendered a HITL approval card first — the native
 * layer additionally refuses unapproved calls.
 */
export async function replyToNotification(
  key: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const agent = loadNativeAgent();
  if (!agent?.replyToNotification) {
    return { ok: false, error: '通知直回需要 Android 原生模块（开发版构建）' };
  }
  try {
    const ok = await agent.replyToNotification(key, text);
    return ok ? { ok: true } : { ok: false, error: '该通知已过期或不支持直接回复' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '回复失败' };
  }
}

export async function hasUsageAccess(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.hasUsageAccess) return false;
  try {
    return await agent.hasUsageAccess();
  } catch {
    return false;
  }
}

/** Aggregated top-app foreground minutes only; never per-event detail. */
export async function getUsageSummary(
  range: 'today' | 'last_24h' = 'today',
): Promise<Array<{ packageName: string; label: string; minutes: number }>> {
  const agent = loadNativeAgent();
  if (!agent?.getUsageSummary) return [];
  try {
    return await agent.getUsageSummary(range);
  } catch {
    return [];
  }
}

export async function hasAccessibilityEnabled(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.hasAccessibilityEnabled) return false;
  try {
    return await agent.hasAccessibilityEnabled();
  } catch {
    return false;
  }
}

export async function getAccessibilityState(): Promise<AccessibilityState> {
  const agent = loadNativeAgent();
  if (!agent?.getAccessibilityState) {
    const enabled = await hasAccessibilityEnabled();
    return { settingsEnabled: enabled, serviceConnected: enabled, activePackage: null };
  }
  try {
    return await agent.getAccessibilityState();
  } catch {
    return { settingsEnabled: false, serviceConnected: false, activePackage: null };
  }
}

export async function readUiTree() {
  const agent = loadNativeAgent();
  if (!agent?.readUiTree) return null;
  try {
    return await agent.readUiTree();
  } catch {
    return null;
  }
}

export async function runPhoneUseActions(actions: unknown[]): Promise<{
  ok: boolean;
  steps: number;
  error?: string;
  afterScreen?: { packageName: string; screenHash: string; nodes: unknown[] } | null;
}> {
  const agent = loadNativeAgent();
  if (!agent?.runPhoneUseActions) {
    return { ok: false, steps: 0, error: '无障碍引擎需要 Android 原生模块' };
  }
  try {
    const result = await agent.runPhoneUseActions(actions);
    return {
      ok: Boolean(result.ok),
      steps: Number(result.steps ?? 0),
      error: result.ok ? undefined : result.reason ?? `执行中断（已完成 ${result.steps ?? 0} 步）`,
      afterScreen: result.afterScreen ?? null,
    };
  } catch (error) {
    return { ok: false, steps: 0, error: error instanceof Error ? error.message : '执行失败' };
  }
}

export async function setNativeAlarm(
  hour: number,
  minute: number,
  label?: string,
  skipUi = true,
): Promise<NativeAlarmResult> {
  const agent = loadNativeAgent();
  if (!agent?.setAlarm) {
    return { ok: false, message: '系统闹钟需要 Android 原生模块' };
  }
  try {
    return await agent.setAlarm(hour, minute, label ?? null, skipUi);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '设置系统闹钟失败' };
  }
}

export async function setNativeTimer(
  durationSec: number,
  label?: string,
  skipUi = true,
): Promise<NativeAlarmResult> {
  const agent = loadNativeAgent();
  if (!agent?.setTimer) {
    return { ok: false, message: '倒计时需要 Android 原生模块' };
  }
  try {
    return await agent.setTimer(durationSec, label ?? null, skipUi);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '设置倒计时失败' };
  }
}

export async function getNextNativeAlarm(): Promise<NextNativeAlarm> {
  const agent = loadNativeAgent();
  if (!agent?.getNextAlarm) {
    return { ok: false, hasAlarm: false, message: '读取系统闹钟需要 Android 原生模块' };
  }
  try {
    return await agent.getNextAlarm();
  } catch (error) {
    return { ok: false, hasAlarm: false, message: error instanceof Error ? error.message : '读取失败' };
  }
}

export async function openNativeAlarmClock(): Promise<{ ok: boolean; message?: string }> {
  const agent = loadNativeAgent();
  if (!agent?.openAlarmClock) {
    return { ok: false, message: '打开系统时钟需要 Android 原生模块' };
  }
  try {
    return await agent.openAlarmClock();
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '打开失败' };
  }
}

export async function stopPhoneUse(): Promise<void> {
  const agent = loadNativeAgent();
  await agent?.stopPhoneUse?.();
}

export async function endPhoneUseSession(returnToApp = false): Promise<void> {
  const agent = loadNativeAgent();
  await agent?.endPhoneUseSession?.(returnToApp);
}

/**
 * Keeps the process (and therefore the device WebSocket) alive in the
 * background. Returns false when the native module is unavailable, which is the
 * honest answer on iOS and in Expo Go rather than a silent no-op.
 */
export async function startDeviceChannelService(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.startForegroundService) return false;
  try {
    return await agent.startForegroundService('Muse 正在后台待命', '任务与提醒会随时到达');
  } catch {
    return false;
  }
}

export async function stopDeviceChannelService(): Promise<void> {
  const agent = loadNativeAgent();
  try {
    await agent?.stopForegroundService?.();
  } catch {
    // Stopping is best-effort.
  }
}

export async function isForegroundServiceRunning(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.isForegroundServiceRunning) return false;
  try {
    return await agent.isForegroundServiceRunning();
  } catch {
    return false;
  }
}

/** Live call state; defaults to "no call" when the module is unavailable. */
export type CallState = { inCall: boolean; ringing: boolean; lastCallEndedAt: number };

export async function getCallState(): Promise<CallState> {
  const agent = loadNativeAgent();
  if (!agent?.getCallState) return { inCall: false, ringing: false, lastCallEndedAt: 0 };
  try {
    return await agent.getCallState();
  } catch {
    return { inCall: false, ringing: false, lastCallEndedAt: 0 };
  }
}

/** Most recent call peer, used for the post-call reply suggestion. */
export async function getLastCallPeer(): Promise<{ peer: string | null; known: boolean }> {
  const agent = loadNativeAgent();
  if (!agent?.getLastCallPeer) return { peer: null, known: false };
  try {
    return await agent.getLastCallPeer();
  } catch {
    return { peer: null, known: false };
  }
}

// ---------------------------------------------------------------------------
// SMS / telephony
// ---------------------------------------------------------------------------

export type SendSmsResult = {
  ok: boolean;
  /** `silent` sent through SmsManager, `composer` opened the system UI instead. */
  mode?: 'silent' | 'composer' | 'rejected' | 'failed';
  /** Null while the platform is still delivering the SENT broadcast. */
  delivered?: boolean | null;
  parts?: number;
  message?: string;
};

export async function sendSms(input: {
  phoneNumber: string;
  body: string;
  subscriptionId?: number;
}): Promise<SendSmsResult> {
  const agent = loadNativeAgent();
  if (!agent?.sendSms) return { ok: false, message: '短信能力不可用（非 Android 或原生模块缺失）' };
  try {
    return (await agent.sendSms(input.phoneNumber, input.body, input.subscriptionId)) as SendSmsResult;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '发送短信失败' };
  }
}

export type PlaceCallResult = {
  ok: boolean;
  mode?: 'direct_call' | 'dialer' | 'rejected' | 'failed';
  message?: string;
};

export async function placeCall(input: {
  phoneNumber: string;
  mode: 'direct_call' | 'dialer_only';
  speakerphone?: boolean;
}): Promise<PlaceCallResult> {
  const agent = loadNativeAgent();
  if (!agent?.placeCall) return { ok: false, message: '拨号能力不可用（非 Android 或原生模块缺失）' };
  try {
    return (await agent.placeCall(
      input.phoneNumber,
      input.mode,
      input.speakerphone ?? false,
    )) as PlaceCallResult;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '拨号失败' };
  }
}

/** Whether SEND_SMS / CALL_PHONE are granted, so the UI can explain the outcome up front. */
export async function getTelephonyPermissionState(): Promise<{ sms: boolean; call: boolean }> {
  const agent = loadNativeAgent();
  if (!agent?.getTelephonyPermissionState) return { sms: false, call: false };
  try {
    return await agent.getTelephonyPermissionState();
  } catch {
    return { sms: false, call: false };
  }
}

export type SmsInboxItem = {
  id: string;
  address: string;
  body: string;
  /** Epoch milliseconds. */
  date: number;
};

export async function hasReadSmsPermission(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.hasReadSmsPermission) return false;
  try {
    return await agent.hasReadSmsPermission();
  } catch {
    return false;
  }
}

/**
 * Reads recent inbox messages. Verification-code bodies never come back from
 * the native layer, so this result is already safe for local extraction.
 */
export async function readRecentSms(
  limit = 30,
  sinceMs = 0,
): Promise<{ ok: boolean; items: SmsInboxItem[]; message?: string }> {
  const agent = loadNativeAgent();
  if (!agent?.readRecentSms) {
    return { ok: false, items: [], message: '当前原生构建不支持短信读取（需重新构建 Dev Build）' };
  }
  try {
    return await agent.readRecentSms(limit, sinceMs);
  } catch (error) {
    return {
      ok: false,
      items: [],
      message: error instanceof Error ? error.message : '读取短信失败',
    };
  }
}

// ---------------------------------------------------------------------------
// Wake word
// ---------------------------------------------------------------------------

export type WakeWordState = {
  running: boolean;
  lastKeyword: string | null;
  lastDetectedAt: number;
  error: string | null;
  hasModel: boolean;
};

const IDLE_WAKE: WakeWordState = {
  running: false,
  lastKeyword: null,
  lastDetectedAt: 0,
  error: null,
  hasModel: false,
};

export async function getWakeWordState(): Promise<WakeWordState> {
  const agent = loadNativeAgent();
  if (!agent?.getWakeWordState) return IDLE_WAKE;
  try {
    return await agent.getWakeWordState();
  } catch {
    return IDLE_WAKE;
  }
}

export async function startWakeWordListener(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.startWakeWord) return false;

  // Android 14+ throws SecurityException from startForeground() when the
  // microphone type is requested without RECORD_AUDIO. That throw happens on
  // the service side, outside this try/catch, so the process was killed and the
  // screen looked like it "crashed on tap". Ask for the grant first.
  try {
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) return false;
  } catch {
    return false;
  }

  try {
    return await agent.startWakeWord();
  } catch {
    return false;
  }
}

export async function stopWakeWordListener(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.stopWakeWord) return false;
  try {
    return await agent.stopWakeWord();
  } catch {
    return false;
  }
}

/**
 * Digital assistant role.
 *
 * Android has no cross-platform API for this; the system settings screen is the
 * only path, so "request" opens it. `getAssistantRoleState` reports whether the
 * role is currently held, based on the intent the system resolves.
 */
export async function requestAssistantRole(): Promise<void> {
  const agent = loadNativeAgent();
  if (agent?.requestAssistantRole) {
    try {
      const ok = await agent.requestAssistantRole();
      if (ok) return;
    } catch {
      // Fall through to the settings screen.
    }
  }
  // Pre-Android 10 (or a ROM that refused the dialog): the settings app is the
  // only path, and it is what the user would have navigated to anyway.
  const IntentLauncher = await import('expo-intent-launcher');
  try {
    await IntentLauncher.startActivityAsync('android.settings.VOICE_INPUT_SETTINGS');
  } catch {
    try {
      await IntentLauncher.startActivityAsync('android.settings.MANAGE_DEFAULT_APPS_SETTINGS');
    } catch {
      // ROM renamed it; the user can still find it manually.
    }
  }
}

export async function getAssistantRoleState(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.isAssistantRoleHeld) return false;
  try {
    return await agent.isAssistantRoleHeld();
  } catch {
    return false;
  }
}

/**
 * Whether Muse is exempt from battery optimisation.
 *
 * Without this the settings row had no state to show, so granting the exemption
 * still looked like the button had done nothing.
 */
export async function isIgnoringBatteryOptimizations(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.isIgnoringBatteryOptimizations) return false;
  try {
    return await agent.isIgnoringBatteryOptimizations();
  } catch {
    return false;
  }
}

/** Photo / screenshot read access, including Android 14+ partial access. */
export async function hasPhotoAccess(): Promise<{ granted: boolean; limited: boolean } | null> {
  const agent = loadNativeAgent();
  if (!agent?.hasPhotoAccess) return null;
  try {
    return await agent.hasPhotoAccess();
  } catch {
    return null;
  }
}

export async function shouldShowPermissionRationale(permission: string): Promise<boolean | null> {
  const agent = loadNativeAgent();
  if (!agent?.shouldShowPermissionRationale) return null;
  try {
    return await agent.shouldShowPermissionRationale(permission);
  } catch {
    return null;
  }
}

export async function restartCallStateObserver(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.restartCallStateObserver) return false;
  try {
    return await agent.restartCallStateObserver();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// GMS-free native Android location
// ---------------------------------------------------------------------------

export async function getLocationProvidersState(): Promise<NativeLocationProvidersState | null> {
  const agent = loadNativeAgent();
  if (!agent?.getLocationProvidersState) return null;
  try {
    return await agent.getLocationProvidersState();
  } catch {
    return null;
  }
}

export async function getNativeLastKnownLocation(maxAgeMs = 30 * 60_000): Promise<NativeLocationFix | null> {
  const agent = loadNativeAgent();
  if (!agent?.getNativeLastKnownLocation) return null;
  try {
    return await agent.getNativeLastKnownLocation(maxAgeMs);
  } catch {
    return null;
  }
}

export async function getNativeFreshLocation(timeoutMs = 10_000): Promise<NativeLocationFix | null> {
  const agent = loadNativeAgent();
  if (!agent?.getNativeFreshLocation) return null;
  try {
    return await agent.getNativeFreshLocation(timeoutMs);
  } catch {
    return null;
  }
}

export async function reverseGeocodeNative(lat: number, lng: number): Promise<{
  found: boolean;
  city?: string;
  district?: string;
  address?: string;
  poiName?: string;
} | null> {
  const agent = loadNativeAgent();
  if (!agent?.reverseGeocodeNative) return null;
  try {
    return await agent.reverseGeocodeNative(lat, lng);
  } catch {
    return null;
  }
}

export async function startNativeLocationWatch(
  minDistanceMeters = 80,
  minTimeMs = 60_000,
): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.startNativeLocationWatch) return false;
  try {
    return await agent.startNativeLocationWatch(minDistanceMeters, minTimeMs);
  } catch {
    return false;
  }
}

export async function stopNativeLocationWatch(): Promise<boolean> {
  const agent = loadNativeAgent();
  if (!agent?.stopNativeLocationWatch) return false;
  try {
    return await agent.stopNativeLocationWatch();
  } catch {
    return false;
  }
}

export function subscribeNativeLocationUpdates(
  listener: (fix: NativeLocationFix) => void,
): () => void {
  const agent = loadNativeAgent();
  if (!agent?.addListener) return () => undefined;
  try {
    const subscription = agent.addListener('onNativeLocationUpdate', listener);
    return () => subscription.remove();
  } catch {
    return () => undefined;
  }
}

// ---------------------------------------------------------------------------
// Call log / installed apps / screenshot OCR
// ---------------------------------------------------------------------------

export type CallLogEntry = {
  number: string;
  name: string | null;
  type: string;
  at: string;
  durationSec: number;
};

export async function readCallLog(
  limit = 10,
  onlyMissed = true,
): Promise<{ ok: boolean; code?: string; items: CallLogEntry[]; message?: string }> {
  const agent = loadNativeAgent() as {
    readCallLog?: (limit: number, onlyMissed: boolean) => Promise<{
      ok: boolean;
      code?: string;
      items: CallLogEntry[];
      message?: string;
    }>;
  } | null;
  if (!agent?.readCallLog) {
    return { ok: false, items: [], message: '当前原生构建不支持读取通话记录' };
  }
  try {
    return await agent.readCallLog(limit, onlyMissed);
  } catch (error) {
    return {
      ok: false,
      items: [],
      message: error instanceof Error ? error.message : '读取通话记录失败',
    };
  }
}

export type InstalledApp = { label: string; packageName: string };

export async function listInstalledApps(
  query?: string,
): Promise<{ ok: boolean; items: InstalledApp[]; message?: string }> {
  const agent = loadNativeAgent() as {
    listInstalledApps?: (query?: string) => Promise<{
      ok: boolean;
      items: InstalledApp[];
      message?: string;
    }>;
  } | null;
  if (!agent?.listInstalledApps) {
    return { ok: false, items: [], message: '当前原生构建不支持读取应用列表' };
  }
  try {
    return await agent.listInstalledApps(query);
  } catch (error) {
    return {
      ok: false,
      items: [],
      message: error instanceof Error ? error.message : '读取应用列表失败',
    };
  }
}

export async function readRecentScreenshotText(): Promise<{
  ok: boolean;
  code?: string;
  text?: string;
  takenAt?: string;
  message?: string;
}> {
  const agent = loadNativeAgent() as {
    readRecentScreenshotText?: () => Promise<{
      ok: boolean;
      code?: string;
      text?: string;
      takenAt?: string;
      message?: string;
    }>;
  } | null;
  if (!agent?.readRecentScreenshotText) {
    return { ok: false, message: '当前原生构建不支持读取截图' };
  }
  try {
    return await agent.readRecentScreenshotText();
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '读取截图失败',
    };
  }
}

/**
 * OCRs an image shared into Muse (or any other local image URI).
 *
 * The text never leaves the device here; callers decide whether to send the
 * extracted text, the original image, or both.
 */
export async function recognizeTextFromUri(uri: string): Promise<{
  ok: boolean;
  text?: string;
  blocks?: number;
  message?: string;
}> {
  const agent = loadNativeAgent() as {
    recognizeTextFromUri?: (uri: string) => Promise<{
      ok: boolean;
      text?: string;
      blocks?: number;
      message?: string;
    }>;
  } | null;
  if (!agent?.recognizeTextFromUri) {
    return { ok: false, message: '当前原生构建不支持本地图片识别' };
  }
  try {
    return await agent.recognizeTextFromUri(uri);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '本地图片识别失败',
    };
  }
}

// ---------------------------------------------------------------------------
// Hardware Sensor Hub motion & posture sensing
// ---------------------------------------------------------------------------

export type NativeMotionSnapshot = {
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
};

export type ForegroundPostureSample = {
  ok: boolean;
  posture:
    | 'desk_still'
    | 'handheld_still'
    | 'handheld_active'
    | 'moving_rhythmic'
    | 'screen_off'
    | 'unavailable'
    | 'insufficient_samples'
    | 'unknown';
  stdDev?: number;
  flatOnSurface?: boolean;
  sampleCount?: number;
};

export async function startNativeMotionMonitor(): Promise<boolean> {
  const agent = loadNativeAgent() as {
    startNativeMotionMonitor?: () => Promise<boolean>;
  } | null;
  if (!agent?.startNativeMotionMonitor) return false;
  try {
    return Boolean(await agent.startNativeMotionMonitor());
  } catch {
    return false;
  }
}

export async function stopNativeMotionMonitor(): Promise<boolean> {
  const agent = loadNativeAgent() as {
    stopNativeMotionMonitor?: () => Promise<boolean>;
  } | null;
  if (!agent?.stopNativeMotionMonitor) return false;
  try {
    return Boolean(await agent.stopNativeMotionMonitor());
  } catch {
    return false;
  }
}

export async function getNativeMotionSnapshot(): Promise<NativeMotionSnapshot | null> {
  const agent = loadNativeAgent() as {
    getNativeMotionSnapshot?: () => Promise<NativeMotionSnapshot>;
  } | null;
  if (!agent?.getNativeMotionSnapshot) return null;
  try {
    return await agent.getNativeMotionSnapshot();
  } catch {
    return null;
  }
}

export function subscribeNativeMotionUpdates(
  listener: (snapshot: NativeMotionSnapshot) => void,
): { remove: () => void } {
  const agent = loadNativeAgent() as {
    addListener?: (
      eventName: string,
      cb: (payload: NativeMotionSnapshot) => void,
    ) => { remove: () => void };
  } | null;
  if (!agent?.addListener) return { remove: () => undefined };
  try {
    return agent.addListener('onNativeMotionUpdate', listener);
  } catch {
    return { remove: () => undefined };
  }
}

export async function sampleForegroundPosture(): Promise<ForegroundPostureSample> {
  const agent = loadNativeAgent() as {
    sampleForegroundPosture?: () => Promise<ForegroundPostureSample>;
  } | null;
  if (!agent?.sampleForegroundPosture) return { ok: false, posture: 'unavailable' };
  try {
    return await agent.sampleForegroundPosture();
  } catch {
    return { ok: false, posture: 'unknown' };
  }
}

export async function sampleHeartRate(): Promise<{ ok: boolean; bpm?: number; reason?: string }> {
  const agent = loadNativeAgent();
  if (!agent?.sampleHeartRate) return { ok: false, reason: 'unavailable' };
  try {
    return await agent.sampleHeartRate();
  } catch {
    return { ok: false, reason: 'error' };
  }
}

// ---------------------------------------------------------------------------
// Device compute health & streaming SHA-256 (On-Device AI)
// ---------------------------------------------------------------------------

export type DeviceComputeHealth = {
  totalRamMb: number;
  availableRamMb: number;
  lowMemory: boolean;
  batteryLevel: number;
  isCharging: boolean;
  batteryTempC: number | null;
  freeStorageMb: number;
};

export async function getDeviceComputeHealth(): Promise<DeviceComputeHealth | null> {
  const agent = loadNativeAgent() as {
    getDeviceComputeHealth?: () => Promise<DeviceComputeHealth>;
  } | null;
  if (!agent?.getDeviceComputeHealth) return null;
  try {
    return await agent.getDeviceComputeHealth();
  } catch {
    return null;
  }
}

export async function sha256FileNative(
  rawPath: string,
): Promise<{ ok: boolean; sha256?: string; sizeBytes?: number; error?: string }> {
  const agent = loadNativeAgent() as {
    sha256File?: (
      p: string,
    ) => Promise<{ ok: boolean; sha256?: string; sizeBytes?: number; error?: string }>;
  } | null;
  if (!agent?.sha256File) {
    return { ok: false, error: '当前原生构建不支持原生 SHA-256 校验' };
  }
  try {
    return await agent.sha256File(rawPath);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '校验失败' };
  }
}
