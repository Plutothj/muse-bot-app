import * as Device from 'expo-notifications';
import { Platform } from 'react-native';

import { apiFetch } from './api/http';

export async function enableNotifications(): Promise<string | null> {
  const current = await Device.getPermissionsAsync();
  const permission = current.granted ? current : await Device.requestPermissionsAsync();
  if (!permission.granted) return null;

  if (Platform.OS === 'android') {
    await Device.setNotificationChannelAsync('default', {
      name: 'Muse',
      importance: Device.AndroidImportance.MAX,
    });
  }

  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  const token = projectId
    ? (await Device.getExpoPushTokenAsync({ projectId })).data
    : (await Device.getDevicePushTokenAsync()).data;

  await apiFetch('/devices', {
    method: 'POST',
    body: { token, platform: Platform.OS },
  });

  return token;
}

export async function registerApprovalCategory(): Promise<void> {
  await Device.setNotificationCategoryAsync('APPROVAL_CATEGORY', [
    { identifier: 'approve', buttonTitle: '批准', options: { opensAppToForeground: true } },
    { identifier: 'reject', buttonTitle: '拒绝', options: { opensAppToForeground: false } },
  ]);
}

export function onApprovalAction(handler: (action: 'approve' | 'reject') => void) {
  return Device.addNotificationResponseReceivedListener((response) => {
    const action = response.actionIdentifier;
    if (action === 'approve' || action === 'reject') handler(action);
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
