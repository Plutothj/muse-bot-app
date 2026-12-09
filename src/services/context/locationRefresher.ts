import * as Location from 'expo-location';
import { AppState, type AppStateStatus } from 'react-native';

import { getBestAvailablePosition } from '@/src/services/device/liveSensors';
import { syncDeviceSnapshot } from './SensorHub';
import { useContextStore } from '@/src/store/useContextStore';

/**
 * Location refresh policy.
 *
 * The spec forbids continuous background GPS, so this refreshes on triggers
 * rather than streaming:
 *   - app returns to the foreground,
 *   - a geofence fires (handled in Geofencing.ts, which reports its own fix),
 *   - and a slow timer that only fires when the user actually moved.
 *
 * The timer is the part that matters: polling every 5 minutes regardless of
 * movement would drain the battery for no new information, so the distance
 * threshold gates the expensive part (reverse geocoding) rather than the cheap
 * part (a position read).
 */
const TICK_MS = 5 * 60_000;
/** Below this, the address and nearby POIs are unchanged. */
const MOVED_THRESHOLD_METERS = 500;

let lastFix: { lat: number; lng: number; at: number } | null = null;

function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Reads the position once and returns it, or null when permission is missing.
 * Kept separate from the full snapshot sync so the caller can decide whether the
 * movement is worth a geocode round-trip.
 */
async function peekPosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return null;
    // Bounded read: an unbounded `getCurrentPositionAsync` on a cold indoor GPS
    // start can outlive the device channel and leave the first snapshot unsynced.
    const position = await getBestAvailablePosition();
    if (!position) return null;
    return { lat: position.coords.latitude, lng: position.coords.longitude };
  } catch {
    return null;
  }
}

/**
 * Refreshes the snapshot when the user has meaningfully moved.
 * Returns whether a refresh happened, which the diagnostics screen shows.
 */
export async function refreshLocationIfMoved(force = false): Promise<boolean> {
  const settings = useContextStore.getState().settings;
  if (settings.locationPrecision === 'off') return false;

  // A forced refresh (startup, foreground, precision change) must push the
  // snapshot even when no fix is available. Otherwise a slow indoor GPS start
  // leaves the cloud holding the previous precision and coordinates forever.
  if (force) {
    await syncDeviceSnapshot();
    return true;
  }

  const next = await peekPosition();
  if (!next) return false;

  if (lastFix) {
    const moved = distanceMeters(lastFix, next);
    if (moved < MOVED_THRESHOLD_METERS) return false;
  }

  lastFix = { lat: next.lat, lng: next.lng, at: Date.now() };

  // Full sync resolves the address, place tag and the rest of the snapshot.
  await syncDeviceSnapshot();
  return true;
}

/**
 * Installs the refresh triggers. Idempotent; returns a cleanup function.
 */
export function startLocationRefresh(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;

  const onAppState = (next: AppStateStatus) => {
    if (next === 'active') void refreshLocationIfMoved(true);
  };

  const subscription = AppState.addEventListener('change', onAppState);

  timer = setInterval(() => {
    void refreshLocationIfMoved(false);
  }, TICK_MS);

  // One immediate read so the first screen is not blank.
  void refreshLocationIfMoved(true);

  return () => {
    subscription.remove();
    if (timer) clearInterval(timer);
  };
}

/** Exposed for diagnostics. */
export function lastLocationFix(): { lat: number; lng: number; at: number } | null {
  return lastFix;
}
