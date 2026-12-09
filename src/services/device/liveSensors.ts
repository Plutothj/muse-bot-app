import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import * as Location from 'expo-location';
import * as Network from 'expo-network';

import { readHealthConnect } from '@/src/services/device/nativeAgent';
import { resolveLocation } from '@/src/services/context/amapClient';
import { useContextStore } from '@/src/store/useContextStore';

/** How long each live location attempt may take before falling through. */
const LIVE_BALANCED_TIMEOUT_MS = 6_000;
const LIVE_HIGH_TIMEOUT_MS = 9_000;
/**
 * A last-known fix this fresh may stand in for a live one when the active watch
 * times out. Anything older is not an answer to "where am I now".
 */
const RECENT_CACHE_MS = 2 * 60_000;
/** After a failed active read, a cache this old is still better than nothing. */
const FALLBACK_CACHE_MS = 30 * 60_000;
/** Diagnostics may show older cached fixes so the provider state is visible. */
const DIAGNOSTIC_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;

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
    return await Location.getLastKnownPositionAsync({ maxAge: DIAGNOSTIC_CACHE_MAX_AGE_MS });
  } catch {
    return null;
  }
}

/**
 * Best available position reading.
 *
 * Three attempts, in order of cost:
 *  1. `Balanced` for 6s — usually fast on Wi-Fi indoors;
 *  2. `High` for 9s — some Samsung/Play-services stacks only fulfil a live
 *     request at high accuracy, even when the caller only needs a street;
 *  3. the last known fix up to 24h old, returned with its timestamp so callers
 *     can label it as cached instead of pretending it is live.
 */
export async function getBestAvailablePosition(): Promise<Location.LocationObject | null> {
  try {
    const balanced = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      LIVE_BALANCED_TIMEOUT_MS,
      'location_balanced',
    ).catch(() => null);
    if (balanced) return balanced;

    const high = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      LIVE_HIGH_TIMEOUT_MS,
      'location_high',
    ).catch(() => null);
    if (high) return high;

    return await getLastKnownPosition();
  } catch (error) {
    console.warn('[device] position read failed', error);
    return null;
  }
}

/**
 * Location policy for an explicit "where am I" answer.
 *
 * Active acquisition is the primary path. A cache is only a fallback:
 *  - a cache under 2 minutes is fresh enough to answer immediately;
 *  - otherwise a short live watch is attempted;
 *  - if that fails, a cache under 30 minutes is returned with its age and an
 *    `activeFailed` flag so the caller can say the live read did not land.
 */
export type LocationAnswer = {
  lat: number;
  lng: number;
  accuracyM?: number;
  source: 'live' | 'cached';
  ageMs: number;
  activeFailed: boolean;
};

export async function getLocationForAnswer(): Promise<LocationAnswer | null> {
  const permission = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (!permission?.granted) return null;

  const recent = await Location.getLastKnownPositionAsync({ maxAge: RECENT_CACHE_MS }).catch(
    () => null,
  );
  if (recent) {
    return {
      lat: recent.coords.latitude,
      lng: recent.coords.longitude,
      accuracyM: recent.coords.accuracy ?? undefined,
      source: 'cached',
      ageMs: Math.max(0, Date.now() - recent.timestamp),
      activeFailed: false,
    };
  }

  const fresh = await acquireFreshLocation(12_000);
  if (fresh) {
    return {
      lat: fresh.position.coords.latitude,
      lng: fresh.position.coords.longitude,
      accuracyM: fresh.position.coords.accuracy ?? undefined,
      source: fresh.live ? 'live' : 'cached',
      ageMs: fresh.ageMs,
      activeFailed: !fresh.live,
    };
  }

  const fallback = await Location.getLastKnownPositionAsync({ maxAge: FALLBACK_CACHE_MS }).catch(
    () => null,
  );
  if (fallback) {
    return {
      lat: fallback.coords.latitude,
      lng: fallback.coords.longitude,
      accuracyM: fallback.coords.accuracy ?? undefined,
      source: 'cached',
      ageMs: Math.max(0, Date.now() - fallback.timestamp),
      activeFailed: true,
    };
  }

  return null;
}

/** Agent-facing location read; uses the active-first policy above. */
export async function getPreciseLocation(): Promise<{
  lat: number;
  lng: number;
  accuracyM?: number;
  source: 'gps' | 'cached';
  ageMs: number;
  activeFailed: boolean;
} | null> {
  const answer = await getLocationForAnswer();
  if (!answer) return null;
  return {
    lat: answer.lat,
    lng: answer.lng,
    accuracyM: answer.accuracyM,
    source: answer.source === 'live' ? 'gps' : 'cached',
    ageMs: answer.ageMs,
    activeFailed: answer.activeFailed,
  };
}

/**
 * Actively acquires a location fix.
 *
 * `getCurrentPositionAsync` returns whatever the provider has (often a stale
 * cache) or times out; a short-lived `watchPositionAsync` actually subscribes to
 * the provider and waits for a new fix. Only a fix stamped during this request
 * counts as live; anything older is returned separately as a cached fallback so
 * callers can label it.
 */
export async function acquireFreshLocation(timeoutMs = 18_000): Promise<{
  position: Location.LocationObject;
  live: boolean;
  ageMs: number;
} | null> {
  const permission = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (!permission?.granted) return null;

  const services = await Location.hasServicesEnabledAsync().catch(() => true);
  if (!services) return null;

  // If the network provider is not usable, Android can show its "提高定位精度"
  // dialog. This is the one switch that makes indoor fixes possible.
  const providers = await Location.getProviderStatusAsync().catch(() => null);
  if (providers && providers.networkAvailable === false) {
    await Location.enableNetworkProviderAsync().catch(() => undefined);
  }

  const startedAt = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let subscription: Location.LocationSubscription | null = null;

    const finish = (value: {
      position: Location.LocationObject;
      live: boolean;
      ageMs: number;
    } | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      subscription?.remove();
      resolve(value);
    };

    timer = setTimeout(() => {
      // The caller decides whether to fall back to a cache; the active attempt
      // itself reports failure so "live" is never confused with "cached".
      finish(null);
    }, timeoutMs);

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 1000,
        distanceInterval: 0,
      },
      (position) => {
        const ageMs = Math.max(0, Date.now() - position.timestamp);
        // A provider may replay its last fix on subscribe. Only a fix produced
        // during this request proves that active acquisition worked.
        if (position.timestamp >= startedAt - 5_000) {
          finish({ position, live: true, ageMs });
        }
      },
    )
      .then((sub) => {
        subscription = sub;
        if (settled) sub.remove();
      })
      .catch(() => {
        // The timeout still handles the cached fallback.
      });
  });
}
export async function diagnoseLocation(): Promise<string> {
  const [permission, services, providers, last] = await Promise.all([
    Location.getForegroundPermissionsAsync().catch(() => null),
    Location.hasServicesEnabledAsync().catch(() => false),
    Location.getProviderStatusAsync().catch(() => null),
    Location.getLastKnownPositionAsync({ maxAge: DIAGNOSTIC_CACHE_MAX_AGE_MS }).catch(() => null),
  ]);
  const lastAge = last ? Math.round((Date.now() - last.timestamp) / 1000) : null;
  const fresh = await acquireFreshLocation(12_000);
  const liveLabel = fresh
    ? `${fresh.position.coords.latitude.toFixed(5)}, ${fresh.position.coords.longitude.toFixed(5)}（${
        fresh.live ? '本次实时' : '缓存'
      }, ${Math.round(fresh.ageMs / 1000)}s 前）`
    : '失败';

  return [
    `权限 ${permission?.granted ? '已授权' : '未授权'}`,
    `定位总开关 ${services ? '开' : '关'}`,
    `GPS ${providers?.gpsAvailable ? '可用' : '不可用'} · 网络 ${providers?.networkAvailable ? '可用' : '不可用'}`,
    `最后缓存 ${
      last
        ? `${last.coords.latitude.toFixed(5)}, ${last.coords.longitude.toFixed(5)}（${lastAge}s 前）`
        : '无'
    }`,
    `本次主动获取 ${liveLabel}`,
  ].join(' · ');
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
    // A "where am I" question uses the active-first policy (recent cache may
    // short-circuit), never an arbitrary old snapshot.
    const answer = await getLocationForAnswer();
    if (!answer) return null;
    const resolved = await resolveLocation({ lat: answer.lat, lng: answer.lng });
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
