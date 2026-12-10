// Web placeholder: push notifications only exist on native devices.

export type EnableNotificationsResult = {
  granted: boolean;
  token: string | null;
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

export async function enableNotifications(): Promise<EnableNotificationsResult> {
  return { granted: false, token: null, pushError: 'Web 预览不支持系统通知' };
}

export async function hasNotificationPermission(): Promise<boolean> {
  return false;
}

export async function registerApprovalCategory(): Promise<void> {}

export function subscribeNotificationResponses(_callbacks: {
  onApproval?: (event: ApprovalNotificationActionEvent) => void;
  onChatReply?: (event: ChatReplyTapEvent) => void;
  onProactive?: (event: ProactiveNotificationActionEvent) => void;
  onBriefing?: (event: BriefingTapEvent) => void;
}): { remove: () => void } {
  return { remove() {} };
}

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

export function onNotification(
  _handler: (title: string, body: string, data?: Record<string, unknown>) => void,
) {
  return { remove() {} };
}
