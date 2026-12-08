import * as Location from 'expo-location';

import { useContextStore } from '@/src/store/useContextStore';

/**
 * Live location read for agent tool calls.
 *
 * The cached snapshot is stale by design (it is refreshed on a slow, power-aware
 * cadence), so a tool that promises "precise location right now" must ask the
 * platform directly. Falls back to the snapshot when permission is missing so
 * the agent still gets an answer instead of a hard failure.
 */
export async function getPreciseLocation(): Promise<{
  lat: number;
  lng: number;
  accuracyM?: number;
  source: 'gps' | 'snapshot';
} | null> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (permission.granted) {
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      return {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracyM: position.coords.accuracy ?? undefined,
        source: 'gps',
      };
    }
  } catch (error) {
    console.warn('[device] precise location failed', error);
  }

  const cached = useContextStore.getState().snapshot.location;
  if (cached?.lat != null && cached?.lng != null) {
    return { lat: cached.lat, lng: cached.lng, source: 'snapshot' };
  }
  return null;
}

/** Whole-device health snapshot as the tool layer can see it. */
export type HealthSummary = {
  sleepHours?: number;
  hrvMs?: number;
  restingHeartRate?: number;
  stepsToday?: number;
  source: 'snapshot';
  /** True when no health provider is connected, so the caller can say so. */
  unavailable?: boolean;
};

/**
 * Health summary.
 *
 * There is no Health Connect / HealthKit bridge in this build, so the only
 * truthful answer is the snapshot the sensing layer already collected — and an
 * explicit "not available" when it has nothing. Returning fabricated vitals
 * would be worse than saying nothing.
 */
export function readHealthSummary(): HealthSummary {
  const snapshot = useContextStore.getState().snapshot;
  const health = snapshot.health;
  const summary: HealthSummary = {
    sleepHours: health?.lastNightSleepHours ?? undefined,
    hrvMs: health?.hrvMs ?? undefined,
    restingHeartRate: health?.restingHeartRate ?? undefined,
    stepsToday: snapshot.motion?.todaySteps ?? undefined,
    source: 'snapshot',
  };
  const hasAnything =
    summary.sleepHours !== undefined || summary.hrvMs !== undefined || summary.stepsToday !== undefined;
  if (!hasAnything) summary.unavailable = true;
  return summary;
}
