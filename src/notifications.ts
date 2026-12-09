// Web placeholder: push notifications only exist on native devices.

export type EnableNotificationsResult = {
  granted: boolean;
  token: string | null;
  pushError?: string;
};

export async function enableNotifications(): Promise<EnableNotificationsResult> {
  return { granted: false, token: null, pushError: 'Web 预览不支持系统通知' };
}

export async function hasNotificationPermission(): Promise<boolean> {
  return false;
}

export async function registerApprovalCategory(): Promise<void> {}

export function onApprovalAction(
  _handler: (action: 'approve' | 'reject', approvalId: string | null) => void,
) {
  return { remove() {} };
}

export function onChatReplyTap(
  _handler: (threadId: string, messageId: string) => void,
) {
  return { remove() {} };
}

export function onNotification(_handler: (title: string, body: string) => void) {
  return { remove() {} };
}
