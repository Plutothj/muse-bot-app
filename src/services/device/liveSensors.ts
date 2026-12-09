import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import * as Location from 'expo-location';
import * as Network from 'expo-network';

import { readHealthConnect } from '@/src/services/device/nativeAgent';
import { resolveLocation } from '@/src/services/context/amapClient';
import { useContextStore } from '@/src/store/useContextStore';

/** How long a platform location read may take before we fall back. */
const LOCATION_TIMEOUT_MS = 6_000;
/** A last-known fix older than this is too stale to answer "right now". */
const LAST_KNOWN_MAX_AGE_MS = 10 * 60_000;

/**
 * Races a promise against a hard deadline.
 *
 * The device channel times out at 25s (`DEVICE_TIMEOUT_MS`), and a cold GPS
 * start indoors can exceed that before the platform gives up. Racing keeps the
 * tool call bounded so the phone answers with the degraded fix instead of the
 * WebSocket request dying first.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}_timeout`)), ms);
    // Attach handlers on both legs: a timeout that wins must not leave the
    // platform promise as an unhandled rejection when it settles later.
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Last known fix, used when a live read is too slow or unavailable. */
async function getLastKnownPosition(): Promise<Location.LocationObject | null> {
  try {
    return await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS });
  } catch {
    return null;
  }
}

/**
 * Best available position reading.
 *
 * `Balanced` resolves through Wi-Fi/cell indoors; requesting `High` forced a
 * satellite cold start and routinely hung for the full device timeout inside
 * buildings. The cached fix covers the remaining gap (GPS off, no sky view).
 */
export async function getBestAvailablePosition(): Promise<Location.LocationObject | null> {
  try {
    return (
      (await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        LOCATION_TIMEOUT_MS,
        'location',
      ).catch(() => null)) ?? (await getLastKnownPosition())
    );
  } catch (error) {
    console.warn('[device] position read failed', error);
    return null;
  }
}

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
      const position = await getBestAvailablePosition();
      if (position) {
        return {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: position.coords.accuracy ?? undefined,
          source: 'gps',
        };
      }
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
 * Live device status.
 *
 * The cloud agent holds only the context snapshot it was last pushed, and that
 * snapshot is deliberately refreshed on a slow, power-aware cadence. Asked "how
 * much battery do I have", reading the snapshot meant answering with minutes-old
 * (or placeholder) numbers — the phone was at 90% and plugged in while the
 * answer said 80%. This reads the hardware at call time.
 */
export type DeviceStatus = {
  batteryLevel: number | null;
  isCharging: boolean | null;
  lowPowerMode: boolean | null;
  model: string | null;
  manufacturer: string | null;
  osName: string | null;
  osVersion: string | null;
  networkType: string | null;
};

export async function readDeviceStatus(): Promise<DeviceStatus> {
  const [power, network] = await Promise.all([
    Battery.getPowerStateAsync().catch(() => null),
    Network.getNetworkStateAsync().catch(() => null),
  ]);

  // `Battery.getPowerStateAsync` returns a level in 0..1 on both platforms.
  const level = power?.batteryLevel;
  const networkType =
    network?.type === Network.NetworkStateType.WIFI
      ? 'wifi'
      : network?.type === Network.NetworkStateType.CELLULAR
        ? 'cellular'
        : network?.isConnected
          ? 'unknown'
          : 'offline';

  return {
    batteryLevel: typeof level === 'number' && level >= 0 ? level : null,
    isCharging: power ? power.batteryState === Battery.BatteryState.CHARGING : null,
    lowPowerMode: power?.lowPowerMode ?? null,
    model: Device.modelName ?? null,
    manufacturer: Device.manufacturer ?? null,
    osName: Device.osName ?? null,
    osVersion: Device.osVersion ?? null,
    networkType,
  };
}

/** Formats a status reading as one line the agent can quote verbatim. */
export function describeDeviceStatus(status: DeviceStatus): string {
  const parts: string[] = [];
  if (status.batteryLevel !== null) {
    parts.push(
      `电量 ${Math.round(status.batteryLevel * 100)}%${status.isCharging ? '（充电中）' : ''}`,
    );
  }
  if (status.lowPowerMode) parts.push('已开启省电模式');
  const deviceName = [status.manufacturer, status.model].filter(Boolean).join(' ');
  if (deviceName) parts.push(deviceName);
  if (status.osName) parts.push(`${status.osName} ${status.osVersion ?? ''}`.trim());
  if (status.networkType) parts.push(status.networkType);
  return parts.length ? parts.join(' · ') : '设备信息不可用';
}

/**
 * Current city/district, resolved live.
 *
 * Deliberately does not read the snapshot: a stale or placeholder city is what
 * made the agent keep insisting the user was in Beijing after they moved and
 * deleted that place.
 */
export async function readCurrentCity(): Promise<{
  city?: string;
  district?: string;
  address?: string;
  placeName?: string;
} | null> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return null;
    // Same bounded read as `getPreciseLocation`: a cold GPS start indoors must
    // not hang the device channel until its 25s timeout.
    const position = await getBestAvailablePosition();
    if (!position) return null;
    const resolved = await resolveLocation({
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    });
    if (!resolved?.found) return null;
    return {
      city: resolved.city,
      district: resolved.district,
      address: resolved.address,
      placeName: resolved.poiName,
    };
  } catch (error) {
    console.warn('[device] current city failed', error);
    return null;
  }
}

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

/**
 * Refreshes health fields from Health Connect (Android) into the context
 * snapshot.
 *
 * Previously the snapshot's health block was only ever written by the Dev
 * Simulator, so the morning brief and the health tool both reported numbers that
 * came from a mock scenario rather than the user's device.
 */
export async function syncHealthSnapshot(): Promise<{
  updated: boolean;
  sleepHours?: number;
  restingHeartRate?: number;
}> {
  const reading = await readHealthConnect();
  if (!reading.available) return { updated: false };
  const { sleepHours: sleep, restingHeartRate: resting } = reading;
  if (sleep === null && resting === null) return { updated: false };

  const store = useContextStore.getState();
  const nextHealth = {
    ...store.snapshot.health,
    ...(sleep !== null ? { lastNightSleepHours: sleep } : {}),
    ...(resting !== null ? { restingHeartRate: Number(resting) } : {}),
  };

  useContextStore.getState().setSnapshot({ health: nextHealth });
  return {
    updated: true,
    sleepHours: sleep ?? undefined,
    restingHeartRate: resting ?? undefined,
  };
}
