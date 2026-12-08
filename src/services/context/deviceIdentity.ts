import { createMMKV } from 'react-native-mmkv';
import { Platform } from 'react-native';

/**
 * Stable device identity for the cloud channel.
 *
 * The hub routes automation calls only to the primary device, and a reconnect
 * must not look like a new phone — so the id is persisted and reused.
 */
const storage = createMMKV({ id: 'muse-device' });
const KEY = 'device-id';

let cached: string | null = null;

export function deviceId(): string {
  if (cached) return cached;

  const stored = storage.getString(KEY);
  if (stored) {
    cached = stored;
    return stored;
  }

  const generated = `${Platform.OS}-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  storage.set(KEY, generated);
  cached = generated;
  return generated;
}
