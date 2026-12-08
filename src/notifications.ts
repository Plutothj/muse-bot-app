// Web placeholder: push notifications only exist on native devices.
export async function enableNotifications(): Promise<string | null> {
  return null;
}

export function onNotification(_handler: (title: string, body: string) => void) {
  return { remove() {} };
}
