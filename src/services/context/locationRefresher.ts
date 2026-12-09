import { AppState, Platform, type AppStateStatus } from 'react-native';

import { distanceMeters } from '@/src/services/context/geo';
import {
  getBestAvailablePosition,
  hasForegroundLocationGrant,
} from '@/src/services/device/liveSensors';
import {
  startNativeLocationWatch,
  stopNativeLocationWatch,
  subscribeNativeLocationUpdates,
  type NativeLocationFix,
} from '@/src/services/device/nativeAgent';
import { useContextStore } from '@/src/store/useContextStore';
import { syncDeviceSnapshot } from './SensorHub';

/**
 * Location refresh & native distance-gated movement monitor.
 *
 * Battery-friendly & GMS-free:
 *  - Registers Android's native `LocationManager` with a spatial gate (80m / 60s)
 *    so real movement triggers `syncDeviceSnapshot` + `evaluateLocationTransition`
 *    even without Google Play Services;
 *  - Also refreshes on foreground return and a gentle 2-minute safety check while
 *    active, gated by 120m movement so stationary users pay zero geocode cost.
 */
const TICK_MS = 2 * 60_000;
/** 120m threshold catches leaving a 150m home fence or walking into a nearby store. */
const MOVED_THRESHOLD_METERS = 120;
const NATIVE_MIN_DISTANCE_METERS = 80;
const NATIVE_MIN_TIME_MS = 60_000;

let lastFix: { lat: number; lng: number; at: number; provider?: string } | null = null;
let watchActive = false;

async function syncNativeWatcherState(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const { settings } = useContextStore.getState();
  const shouldWatch =
    settings.locationPrecision !== 'off' &&
    !settings.hiddenMode &&
    (await hasForegroundLocationGrant());

  if (shouldWatch && !watchActive) {
    watchActive = await startNativeLocationWatch(NATIVE_MIN_DISTANCE_METERS, NATIVE_MIN_TIME_MS);
  } else if (!shouldWatch && watchActive) {
    await stopNativeLocationWatch();
    watchActive = false;
  }
}

async function peekPosition(): Promise<{ lat: number; lng: number; accuracyM?: number; provider?: string } | null> {
  try {
    if (!(await hasForegroundLocationGrant())) return null;
    const position = await getBestAvailablePosition();
    if (!position) return null;
    return {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracyM: position.coords.accuracy ?? undefined,
      provider: position.provider,
    };
  } catch {
    return null;
  }
}

/**
 * Refreshes the snapshot when the user has meaningfully moved (or when forced).
 */
export async function refreshLocationIfMoved(force = false): Promise<boolean> {
  const settings = useContextStore.getState().settings;
  await syncNativeWatcherState();

  if (settings.locationPrecision === 'off' || settings.hiddenMode) return false;

  if (force) {
    await syncDeviceSnapshot({ forceFreshLocation: true });
    const loc = useContextStore.getState().snapshot.location;
    if (loc?.lat !== undefined && loc?.lng !== undefined) {
      lastFix = { lat: loc.lat, lng: loc.lng, at: Date.now(), provider: loc.provider };
    }
    return true;
  }

  const next = await peekPosition();
  if (!next) return false;

  if (lastFix) {
    const moved = distanceMeters(lastFix, next);
    if (moved < MOVED_THRESHOLD_METERS) return false;
  }

  lastFix = { lat: next.lat, lng: next.lng, at: Date.now(), provider: next.provider };
  await syncDeviceSnapshot({ overrideFix: next });
  return true;
}

/**
 * Installs foreground, native distance-gated watch, and safety-net triggers.
 */
export function startLocationRefresh(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastNativeSyncAt = 0;

  const onNativeUpdate = (fix: NativeLocationFix) => {
    if (!fix.ok || typeof fix.lat !== 'number' || typeof fix.lng !== 'number') return;
    const now = Date.now();
    // Debounce burst updates from multiple providers.
    if (now - lastNativeSyncAt < 25_000) return;

    const coords = {
      lat: fix.lat,
      lng: fix.lng,
      accuracyM: fix.accuracy ?? undefined,
      provider: fix.provider,
    };
    if (lastFix && distanceMeters(lastFix, coords) < 60 && now - lastFix.at < 3 * 60_000) {
      return;
    }
    lastNativeSyncAt = now;
    lastFix = { lat: coords.lat, lng: coords.lng, at: now, provider: coords.provider };
    void syncDeviceSnapshot({ overrideFix: coords });
  };

  const unsubNative = subscribeNativeLocationUpdates(onNativeUpdate);

  // React to settings changes (precision toggled on/off or hiddenMode flipped).
  const unsubStore = useContextStore.subscribe((state, prev) => {
    if (
      state.settings.locationPrecision !== prev.settings.locationPrecision ||
      state.settings.hiddenMode !== prev.settings.hiddenMode
    ) {
      void syncNativeWatcherState();
    }
  });

  const onAppState = (next: AppStateStatus) => {
    if (next === 'active') void refreshLocationIfMoved(true);
  };
  const appSub = AppState.addEventListener('change', onAppState);

  timer = setInterval(() => {
    if (AppState.currentState === 'active') {
      void refreshLocationIfMoved(false);
    }
  }, TICK_MS);

  void syncNativeWatcherState();

  return () => {
    unsubNative();
    unsubStore();
    appSub.remove();
    if (timer) clearInterval(timer);
    if (watchActive) {
      void stopNativeLocationWatch();
      watchActive = false;
    }
  };
}

export function lastLocationFix(): { lat: number; lng: number; at: number; provider?: string } | null {
  return lastFix;
}
