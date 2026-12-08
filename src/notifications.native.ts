import * as Device from 'expo-notifications';
import { Platform } from 'react-native';

import { API_BASE_URL } from './api/client';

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

  await fetch(`${API_BASE_URL}/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, platform: Platform.OS }),
  });

  return token;
}

export function onNotification(handler: (title: string, body: string) => void) {
  return Device.addNotificationReceivedListener((notification) => {
    handler(
      notification.request.content.title ?? 'Muse',
      notification.request.content.body ?? '',
    );
  });
}
