import * as Device from 'expo-notifications';
import { Platform } from 'react-native';

import { apiFetch } from './api/http';

/**
 * Enables local notifications and, when possible, cloud push.
 *
 * These are two different capabilities and must not be coupled:
 *
 *  - **Local notifications** only need POST_NOTIFICATIONS. Everything the agent
 *    schedules on-device (approvals, reminders, live-task progress) works with
 *    just that grant.
 *  - **Cloud push** additionally needs an FCM setup (google-services.json or an
 *    EAS project). `getDevicePushTokenAsync` *throws* when that is missing.
 *
 * The old version treated the second as part of the first: a missing FCM config
 * made the whole call throw, the caller's catch swallowed it, and the onboarding
 * switch snapped back to off even though the user had just granted permission.
 * Now the token is best-effort and the result says which half succeeded.
 */
export type EnableNotificationsResult = {
  /** POST_NOTIFICATIONS is granted; local notifications will work. */
  granted: boolean;
  /** Device push token, when FCM/EAS is configured. */
  token: string | null;
  /** Why the token is missing, for the settings row. */
  pushError?: string;
};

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
    // The channel matrix is created elsewhere; this legacy channel stays so any
    // older scheduled notification still has somewhere to land.
    await Device.setNotificationChannelAsync('default', {
      name: 'Muse',
      importance: Device.AndroidImportance.MAX,
    }).catch(() => undefined);
  }

  return { granted: true, ...(await registerPushToken()) };
}

/**
 * Best-effort token registration.
 *
 * Never throws: a missing FCM config is a deployment gap, not a reason to claim
 * notifications are unavailable.
 */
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
    // The token exists but the server did not accept it; keep it so a later
    // retry can resend without asking the OS again.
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

export async function registerApprovalCategory(): Promise<void> {
  await Device.setNotificationCategoryAsync('APPROVAL_CATEGORY', [
    { identifier: 'approve', buttonTitle: '批准', options: { opensAppToForeground: true } },
    { identifier: 'reject', buttonTitle: '拒绝', options: { opensAppToForeground: false } },
  ]);
}

/**
 * Delivers the tapped approval action together with the approval id the
 * notification carried. The id used to be dropped, which is why the caller
 * hardcoded `'a1'` and every real approval card ignored the button.
 */
export function onApprovalAction(
  handler: (action: 'approve' | 'reject', approvalId: string | null) => void,
) {
  return Device.addNotificationResponseReceivedListener((response) => {
    const action = response.actionIdentifier;
    if (action !== 'approve' && action !== 'reject') return;
    const data = response.notification.request.content.data as
      | { approvalId?: unknown }
      | undefined;
    const approvalId = typeof data?.approvalId === 'string' ? data.approvalId : null;
    handler(action, approvalId);
  });
}

/**
 * Handles a tap on a `chat_reply` banner.
 *
 * The banner is raised while the app is in the background, and by the time the
 * user taps it the message may already be persisted. This reports the ids the
 * banner carried so the caller can resume that exact turn instead of leaving the
 * user on a thread whose newest answer is missing.
 */
export function onChatReplyTap(
  handler: (threadId: string, messageId: string) => void,
) {
  return Device.addNotificationResponseReceivedListener((response) => {
    // Only a plain tap counts: the action-identifier check keeps approval
    // buttons from also being treated as "open the chat".
    if (response.actionIdentifier !== Device.DEFAULT_ACTION_IDENTIFIER) return;
    const data = response.notification.request.content.data as
      | { kind?: unknown; threadId?: unknown; messageId?: unknown }
      | undefined;
    if (data?.kind !== 'chat_reply') return;
    const threadId = typeof data.threadId === 'string' ? data.threadId : 'main';
    const messageId = typeof data.messageId === 'string' ? data.messageId : '';
    if (!messageId) return;
    handler(threadId, messageId);
  });
}

export function onNotification(handler: (title: string, body: string) => void) {
  return Device.addNotificationReceivedListener((notification) => {
    handler(
      notification.request.content.title ?? 'Muse',
      notification.request.content.body ?? '',
    );
  });
}
