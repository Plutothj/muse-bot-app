import { Platform } from 'react-native';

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
  listReplyableNotifications?: () => Promise<
    Array<{ key: string; sender: string; app: string; preview: string; canReply: boolean }>
  >;
  replyToNotification?: (key: string, text: string) => Promise<boolean>;
  hasUsageAccess?: () => Promise<boolean>;
  getUsageSummary?: (range: 'today' | 'last_24h') => Promise<
    Array<{ packageName: string; label: string; minutes: number }>
  >;
  hasAccessibilityEnabled?: () => Promise<boolean>;
  readUiTree?: () => Promise<{ packageName: string; screenHash: string; nodes: unknown[] } | null>;
  runPhoneUseActions?: (actions: unknown[]) => Promise<{ ok: boolean; steps: number }>;
  stopPhoneUse?: () => Promise<void>;
  startForegroundService?: (title?: string, text?: string) => Promise<boolean>;
  stopForegroundService?: () => Promise<boolean>;
  isForegroundServiceRunning?: () => Promise<boolean>;
};

function loadNativeAgent(): NativeAgent | null {
  if (Platform.OS !== 'android') return null;
  try {
    // Resolved lazily so web/iOS bundles never try to load a native module.
    // Path is relative to this file: src/services/device → ../../../modules.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('../../../modules/muse-android-agent/src');
    return (mod?.default ?? mod) as NativeAgent;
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

export async function listReplyableNotifications(): Promise<ReplyableNotification[]> {
  const agent = loadNativeAgent();
  if (!agent?.listReplyableNotifications) return [];
  try {
    return await agent.listReplyableNotifications();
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

export async function readUiTree() {
  const agent = loadNativeAgent();
  if (!agent?.readUiTree) return null;
  try {
    return await agent.readUiTree();
  } catch {
    return null;
  }
}

export async function runPhoneUseActions(actions: unknown[]) {
  const agent = loadNativeAgent();
  if (!agent?.runPhoneUseActions) {
    return { ok: false, steps: 0, error: '无障碍引擎需要 Android 原生模块' };
  }
  try {
    const result = await agent.runPhoneUseActions(actions);
    return { ...result, error: undefined };
  } catch (error) {
    return { ok: false, steps: 0, error: error instanceof Error ? error.message : '执行失败' };
  }
}

export async function stopPhoneUse(): Promise<void> {
  const agent = loadNativeAgent();
  await agent?.stopPhoneUse?.();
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
