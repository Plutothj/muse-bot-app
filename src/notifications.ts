// Web placeholder: push notifications only exist on native devices.
export async function enableNotifications(): Promise<string | null> {
  return null;
}

export async function registerApprovalCategory(): Promise<void> {}

export function onApprovalAction(
  _handler: (action: 'approve' | 'reject', approvalId: string | null) => void,
) {
  return { remove() {} };
}

export function onNotification(_handler: (title: string, body: string) => void) {
  return { remove() {} };
}
