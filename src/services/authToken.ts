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
 * SecureStore on every request. All HTTP entry points await `loadAuthToken`
 * before reading the cache, including requests mounted before RootLayout's
 * effects run.
 */
let cachedToken: string | null = null;
let hydrated = false;
let hydration: Promise<string | null> | null = null;
let revision = 0;

export function getCachedToken(): string | null {
  return cachedToken;
}

export function loadAuthToken(): Promise<string | null> {
  if (hydrated || Platform.OS === 'web') return Promise.resolve(cachedToken);
  if (hydration) return hydration;
  const startedAt = revision;
  hydration = (async () => {
    try {
      const stored = await SecureStore.getItemAsync(KEY);
      // A token saved/cleared while the read was in flight is newer than it.
      if (startedAt === revision) cachedToken = stored?.trim() || null;
      hydrated = true;
    } catch {
      // A missing/unavailable credential will produce an actionable 401. Do
      // not clear a token that was saved while SecureStore was being read.
    }
    return cachedToken;
  })().finally(() => { hydration = null; });
  return hydration;
}

export async function saveAuthToken(token: string): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) {
    await clearAuthToken();
    return;
  }
  revision += 1;
  if (Platform.OS !== 'web') await SecureStore.setItemAsync(KEY, trimmed);
  cachedToken = trimmed;
  hydrated = true;
}

export async function clearAuthToken(): Promise<void> {
  revision += 1;
  if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(KEY);
  cachedToken = null;
  hydrated = true;
}

export function hasAuthToken(): boolean {
  return Boolean(cachedToken);
}
