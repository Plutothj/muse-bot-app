import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * API token storage.
 *
 * The backend accepts a single bearer token (`BOT_API_TOKEN`) and rejects every
 * `/v1/*` call without it. The app had the hook for this — `setAuthTokenProvider`
 * — but nothing ever registered a provider, so a deployment with a token set was
 * unusable from the phone.
 *
 * Stored in SecureStore (Keystore-backed on Android) rather than MMKV: this is a
 * credential, and MMKV files are plain bytes on disk.
 */
const KEY = 'muse-api-token';

/**
 * Cached in memory so the synchronous header builder does not have to await
 * SecureStore on every request. `hydrateAuthToken` warms it at startup.
 */
let cachedToken: string | null = null;

export function getCachedToken(): string | null {
  return cachedToken;
}

export async function loadAuthToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const stored = await SecureStore.getItemAsync(KEY);
    cachedToken = stored?.trim() || null;
    return cachedToken;
  } catch {
    return null;
  }
}

export async function saveAuthToken(token: string): Promise<void> {
  const trimmed = token.trim();
  if (Platform.OS === 'web') {
    cachedToken = trimmed || null;
    return;
  }
  if (!trimmed) {
    await clearAuthToken();
    return;
  }
  await SecureStore.setItemAsync(KEY, trimmed);
  cachedToken = trimmed;
}

export async function clearAuthToken(): Promise<void> {
  cachedToken = null;
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Removing a missing key is fine.
  }
}

export function hasAuthToken(): boolean {
  return Boolean(cachedToken);
}
