import * as Device from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

import { apiFetch, setAuthTokenProvider } from './api/http';
import { getCachedToken, loadAuthToken } from './services/authToken';
import {
  CATEGORY_APPROVAL_HIGH_RISK,
  CATEGORY_APPROVAL_QUICK,
  CATEGORY_PROACTIVE,
  dismissApprovalNotification,
} from './services/notifications/present';

const BACKGROUND_NOTIFICATION_TASK = 'MUSE_BACKGROUND_NOTIFICATION_TASK';

export type EnableNotificationsResult = {
  /** POST_NOTIFICATIONS is granted; local notifications will work. */
  granted: boolean;
  /** Device push token, when FCM/EAS is configured. */
  token: string | null;
  /** Why the token is missing, for the settings row. */
  pushError?: string;
};

export type ApprovalNotificationActionEvent = {
  action: 'approve' | 'reject' | 'review';
  approvalId: string;
  threadId?: string;
};

export type ProactiveNotificationActionEvent = {
  action: 'snooze_30m' | 'mute_type' | 'open';
  eventType?: string;
  title?: string;
  body?: string;
  threadId?: string;
  notificationId?: string;
};

export type ChatReplyTapEvent = {
  threadId: string;
  messageId: string;
};

export type BriefingTapEvent = {
  feedId?: string;
};

// Configure foreground notification behavior once at module load.
// While the app is active, InAppBanner renders approvals and briefings, so the
// system heads-up stays out of the way and they only join the shade list.
// Proactive alerts are the exception: they fire the moment the user unlocks, so
// suppressing them in the foreground meant they were never seen at all.
try {
  Device.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as { kind?: unknown } | undefined;
      const isForeground = AppState.currentState === 'active';
      const isApproval = data?.kind === 'approval';
      const isBriefing = data?.kind === 'briefing';
      // Server pushes use `kind: 'proactive'`; locally scheduled notices use
      // `proactive_notice`. Both must surface as a heads-up while foregrounded.
      const isProactive = data?.kind === 'proactive_notice' || data?.kind === 'proactive';
      if (isForeground) {
        return {
          shouldShowBanner: isProactive,
          shouldShowList: isApproval || isBriefing || isProactive,
          shouldPlaySound: isApproval || isProactive,
          shouldSetBadge: false,
        };
      }
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: data?.kind !== 'progress' && data?.kind !== 'daemon',
        shouldSetBadge: false,
      };
    },
  });
} catch {
  // Safe no-op in tests or environments without native notifications module.
}

/** Tracks response IDs already handled so cold-start + live listeners never double-fire. */
const handledResponseKeys = new Set<string>();

function responseDedupKey(response: Device.NotificationResponse): string {
  return `${response.notification.request.identifier}:${response.actionIdentifier}:${response.notification.date}`;
}

function claimResponse(response: Device.NotificationResponse): boolean {
  const key = responseDedupKey(response);
  if (handledResponseKeys.has(key)) return false;
  handledResponseKeys.add(key);
  if (handledResponseKeys.size > 100) {
    const first = handledResponseKeys.values().next().value;
    if (first) handledResponseKeys.delete(first);
  }
  return true;
}

/**
 * Resolves a notification-tray action directly against the cloud when the app is
 * backgrounded or terminated (Android headless background notification task).
 */
async function handleBackgroundResponse(response: Device.NotificationResponse): Promise<void> {
  const action = response.actionIdentifier;
  const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;

  // Ensure auth token is hydrated before posting to the server.
  setAuthTokenProvider(() => getCachedToken());
  await loadAuthToken().catch(() => undefined);

  if (action === 'approve' || action === 'reject') {
    const approvalId = typeof data.approvalId === 'string' ? data.approvalId : null;
    if (!approvalId) return;
    const status = action === 'approve' ? 'approved' : 'rejected';
    await dismissApprovalNotification(approvalId);
    try {
      await apiFetch(`/v1/approvals/${encodeURIComponent(approvalId)}/resolve`, {
        method: 'POST',
        body: { status, scope: 'once' },
        timeoutMs: 12_000,
      });
    } catch (error) {
      console.warn('[notification-bg] failed to resolve approval in background', error);
    }
    return;
  }

  if (action === 'snooze_30m' || action === 'mute_type') {
    const eventType = typeof data.eventType === 'string' ? data.eventType : undefined;
    const dedupTopic = typeof data.dedupTopic === 'string' ? data.dedupTopic : undefined;
    const notifId = response.notification.request.identifier;
    if (notifId) {
      await Device.dismissNotificationAsync(notifId).catch(() => undefined);
    }
    try {
      await apiFetch('/v1/proactive/feedback', {
        method: 'POST',
        body: {
          action,
          eventType,
          dedupTopic,
          title: response.notification.request.content.title ?? undefined,
          body: response.notification.request.content.body ?? undefined,
        },
        timeoutMs: 8_000,
      });
    } catch (error) {
      console.warn('[notification-bg] failed to send proactive feedback', error);
    }
  }
}

// Register the headless Android background notification action handler at module scope.
if (Platform.OS === 'android') {
  try {
    if (!TaskManager.isTaskDefined(BACKGROUND_NOTIFICATION_TASK)) {
      TaskManager.defineTask<Device.NotificationTaskPayload>(
        BACKGROUND_NOTIFICATION_TASK,
        async ({ data }) => {
          if (data && typeof data === 'object' && 'actionIdentifier' in data) {
            const response = data as unknown as Device.NotificationResponse;
            if (claimResponse(response)) {
              await handleBackgroundResponse(response);
            }
          }
          return Device.BackgroundNotificationTaskResult.NewData;
        },
      );
    }
  } catch {
    // Non-fatal in environments without TaskManager native support.
  }
}

export async function enableNotifications(): Promise<EnableNotificationsResult> {
  try {
    const current = await Device.getPermissionsAsync();
    const permission = current.granted ? current : await Device.requestPermissionsAsync();
    if (!permission.granted) return { granted: false, token: null };
  } catch (error) {
    return {
      granted: false,
      token: null,
      pushError: error instanceof Error ? error.message : '无法请求通知权限',
    };
  }

  if (Platform.OS === 'android') {
    await Device.setNotificationChannelAsync('default', {
      name: 'Muse',
      importance: Device.AndroidImportance.MAX,
    }).catch(() => undefined);
  }

  return { granted: true, ...(await registerPushToken()) };
}

async function registerPushToken(): Promise<{ token: string | null; pushError?: string }> {
  let token: string | null = null;
  try {
    const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    token = projectId
      ? (await Device.getExpoPushTokenAsync({ projectId })).data
      : (await Device.getDevicePushTokenAsync()).data;
  } catch (error) {
    return {
      token: null,
      pushError:
        error instanceof Error
          ? error.message
          : '未配置 FCM / EAS，云端推送不可用（本地通知仍正常）',
    };
  }

  if (!token) return { token: null, pushError: '没有取得推送 token' };

  try {
    await apiFetch('/devices', {
      method: 'POST',
      body: { token, platform: Platform.OS },
      timeoutMs: 8000,
    });
  } catch (error) {
    return {
      token,
      pushError: error instanceof Error ? error.message : '无法把设备注册到云端',
    };
  }

  return { token };
}

/** Whether the OS currently allows notifications. */
export async function hasNotificationPermission(): Promise<boolean> {
  try {
    const current = await Device.getPermissionsAsync();
    return current.granted;
  } catch {
    return false;
  }
}

/**
 * Registers interactive notification categories and Android's headless background
 * response task so tray buttons ("批准" / "拒绝" / "30分钟后" / "少提醒这类") work
 * both foregrounded and backgrounded.
 */
export async function registerApprovalCategory(): Promise<void> {
  await Promise.all([
    // Medium-risk approvals: allow direct approve or reject from the notification tray.
    Device.setNotificationCategoryAsync(CATEGORY_APPROVAL_QUICK, [
      { identifier: 'approve', buttonTitle: '批准', options: { opensAppToForeground: false } },
      { identifier: 'reject', buttonTitle: '拒绝', options: { opensAppToForeground: false } },
    ]),
    // High-risk irreversible approvals (SMS, call, delete, payment): force opening the
    // app to review full details before confirming, while allowing fast reject from shade.
    Device.setNotificationCategoryAsync(CATEGORY_APPROVAL_HIGH_RISK, [
      {
        identifier: 'review_approve',
        buttonTitle: '核对并批准',
        options: { opensAppToForeground: true },
      },
      { identifier: 'reject', buttonTitle: '直接拒绝', options: { opensAppToForeground: false } },
    ]),
    // Proactive notices: 1-tap snooze or negative feedback straight from the shade.
    Device.setNotificationCategoryAsync(CATEGORY_PROACTIVE, [
      {
        identifier: 'snooze_30m',
        buttonTitle: '30分钟后再提醒',
        options: { opensAppToForeground: false },
      },
      {
        identifier: 'mute_type',
        buttonTitle: '少提醒这类',
        options: { opensAppToForeground: false },
      },
    ]),
  ]);

  if (Platform.OS === 'android') {
    await Device.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch(() => undefined);
  }
}

function dispatchResponse(
  response: Device.NotificationResponse,
  callbacks: {
    onApproval?: (event: ApprovalNotificationActionEvent) => void;
    onChatReply?: (event: ChatReplyTapEvent) => void;
    onProactive?: (event: ProactiveNotificationActionEvent) => void;
    onBriefing?: (event: BriefingTapEvent) => void;
  },
): void {
  if (!claimResponse(response)) return;
  const action = response.actionIdentifier;
  const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
  const kind = typeof data.kind === 'string' ? data.kind : '';
  const approvalId = typeof data.approvalId === 'string' ? data.approvalId : null;
  const threadId = typeof data.threadId === 'string' ? data.threadId : 'main';

  // 1. Approval tray actions & plain tap on approval notification
  if (action === 'approve' || action === 'reject') {
    if (approvalId) {
      callbacks.onApproval?.({ action, approvalId, threadId });
    }
    return;
  }
  if (
    action === 'review_approve' ||
    (action === Device.DEFAULT_ACTION_IDENTIFIER && kind === 'approval' && approvalId)
  ) {
    if (approvalId) {
      callbacks.onApproval?.({ action: 'review', approvalId, threadId });
    }
    return;
  }

  // 2. Proactive tray actions & plain tap
  if (action === 'snooze_30m' || action === 'mute_type') {
    callbacks.onProactive?.({
      action,
      eventType: typeof data.eventType === 'string' ? data.eventType : undefined,
      title: response.notification.request.content.title ?? undefined,
      body: response.notification.request.content.body ?? undefined,
      threadId,
      notificationId: response.notification.request.identifier,
    });
    return;
  }
  if (action === Device.DEFAULT_ACTION_IDENTIFIER && kind === 'proactive_notice') {
    callbacks.onProactive?.({
      action: 'open',
      eventType: typeof data.eventType === 'string' ? data.eventType : undefined,
      threadId,
      notificationId: response.notification.request.identifier,
    });
    return;
  }

  // 3. Plain tap on `chat_reply` banner
  if (action === Device.DEFAULT_ACTION_IDENTIFIER && kind === 'chat_reply') {
    const messageId = typeof data.messageId === 'string' ? data.messageId : '';
    callbacks.onChatReply?.({ threadId, messageId });
    return;
  }

  // 4. Plain tap on `briefing` notification
  if (action === Device.DEFAULT_ACTION_IDENTIFIER && kind === 'briefing') {
    const feedId = typeof data.feedId === 'string' ? data.feedId : undefined;
    callbacks.onBriefing?.({ feedId });
  }
}

/**
 * Subscribes to ALL notification tray interactions (live + cold-start initial response)
 * with deduplication so tapping a notification from a killed state never drops.
 */
export function subscribeNotificationResponses(callbacks: {
  onApproval?: (event: ApprovalNotificationActionEvent) => void;
  onChatReply?: (event: ChatReplyTapEvent) => void;
  onProactive?: (event: ProactiveNotificationActionEvent) => void;
  onBriefing?: (event: BriefingTapEvent) => void;
}): { remove: () => void } {
  // Cold-start catch-up: if the user launched the app by tapping a notification or
  // one of its action buttons, `getLastNotificationResponseAsync` delivers it once.
  void Device.getLastNotificationResponseAsync()
    .then((initial) => {
      if (initial) dispatchResponse(initial, callbacks);
    })
    .catch(() => undefined);

  return Device.addNotificationResponseReceivedListener((response) => {
    dispatchResponse(response, callbacks);
  });
}

/** Legacy convenience wrapper kept for compatibility. */
export function onApprovalAction(
  handler: (action: 'approve' | 'reject', approvalId: string | null) => void,
) {
  return subscribeNotificationResponses({
    onApproval: (event) => {
      if (event.action === 'approve' || event.action === 'reject') {
        handler(event.action, event.approvalId);
      }
    },
  });
}

/** Legacy convenience wrapper kept for compatibility. */
export function onChatReplyTap(handler: (threadId: string, messageId: string) => void) {
  return subscribeNotificationResponses({
    onChatReply: (event) => {
      if (event.messageId) handler(event.threadId, event.messageId);
    },
  });
}

export function onNotification(
  handler: (title: string, body: string, data?: Record<string, unknown>) => void,
) {
  return Device.addNotificationReceivedListener((notification) => {
    handler(
      notification.request.content.title ?? 'Muse',
      notification.request.content.body ?? '',
      (notification.request.content.data ?? {}) as Record<string, unknown>,
    );
  });
}
