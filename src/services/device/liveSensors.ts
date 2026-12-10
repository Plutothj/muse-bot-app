import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import { Platform } from 'react-native';

import {
  getLocationProvidersState,
  getNativeFreshLocation,
  getNativeLastKnownLocation,
  getNativeMotionSnapshot,
  reverseGeocodeNative,
  sampleHeartRate,
  type NativeLocationFix,
} from '@/src/services/device/nativeAgent';
import { getDailyMotionState, recordBootSteps } from '@/src/services/context/MotionTracker';
import { resolveLocation } from '@/src/services/context/amapClient';
import { useContextStore } from '@/src/store/useContextStore';

/** How long a live acquisition may run before falling back to cache. */
const NATIVE_LIVE_TIMEOUT_MS = 10_000;
const EXPO_BALANCED_TIMEOUT_MS = 6_000;
/** Fresh last-known cache window that can answer immediately without blocking. */
const INSTANT_CACHE_MS = 90_000;
/** Maximum age for a degraded fallback cache after live providers time out. */
const FALLBACK_CACHE_MS = 30 * 60_000;
/** Diagnostics window so provider history stays visible. */
const DIAGNOSTIC_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}_timeout`)), ms);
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

function toLocationObject(fix: NativeLocationFix): Location.LocationObject | null {
  if (!fix.ok || typeof fix.lat !== 'number' || typeof fix.lng !== 'number') return null;
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return null;
  if (fix.lat === 0 && fix.lng === 0) return null;
  return {
    coords: {
      latitude: fix.lat,
      longitude: fix.lng,
      altitude: null,
      accuracy: fix.accuracy ?? null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: fix.timestamp ?? Date.now(),
  };
}

/**
 * Checks whether foreground location permission is currently granted.
 * Checks both native Android state (GMS-free) and `expo-location`.
 */
export async function hasForegroundLocationGrant(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    const nativeState = await getLocationProvidersState();
    if (nativeState) return nativeState.fineGranted || nativeState.coarseGranted;
  }
  const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
  return perm?.granted === true;
}

export async function isLocationServicesOn(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    const nativeState = await getLocationProvidersState();
    if (nativeState) return nativeState.servicesEnabled;
  }
  return Location.hasServicesEnabledAsync().catch(() => true);
}

export type LocationAnswer = {
  lat: number;
  lng: number;
  accuracyM?: number;
  provider?: string;
  source: 'live' | 'cached';
  ageMs: number;
  activeFailed: boolean;
};

/**
 * Fastest reliable last-known position across Android native providers
 * (Fused / Network / GPS / Passive) + Expo GMS cache.
 */
export async function getLastKnownBest(maxAgeMs = FALLBACK_CACHE_MS): Promise<LocationAnswer | null> {
  const candidates: LocationAnswer[] = [];

  if (Platform.OS === 'android') {
    const nativeFix = await getNativeLastKnownLocation(maxAgeMs).catch(() => null);
    if (nativeFix?.ok && typeof nativeFix.lat === 'number' && typeof nativeFix.lng === 'number') {
      const ageMs = nativeFix.ageMs ?? Math.max(0, Date.now() - (nativeFix.timestamp ?? Date.now()));
      if (ageMs <= maxAgeMs) {
        candidates.push({
          lat: nativeFix.lat,
          lng: nativeFix.lng,
          accuracyM: nativeFix.accuracy ?? undefined,
          provider: nativeFix.provider ?? 'native',
          source: 'cached',
          ageMs,
          activeFailed: false,
        });
      }
    }
  }

  const expoLast = await Location.getLastKnownPositionAsync({ maxAge: maxAgeMs }).catch(() => null);
  if (expoLast && !(expoLast.coords.latitude === 0 && expoLast.coords.longitude === 0)) {
    const ageMs = Math.max(0, Date.now() - expoLast.timestamp);
    if (ageMs <= maxAgeMs) {
      candidates.push({
        lat: expoLast.coords.latitude,
        lng: expoLast.coords.longitude,
        accuracyM: expoLast.coords.accuracy ?? undefined,
        provider: 'gms_cache',
        source: 'cached',
        ageMs,
        activeFailed: false,
      });
    }
  }

  if (candidates.length === 0) return null;
  // Prefer fresher fix; break close ties by tighter accuracy.
  candidates.sort((a, b) => {
    const ageDiff = a.ageMs - b.ageMs;
    if (Math.abs(ageDiff) > 45_000) return ageDiff;
    return (a.accuracyM ?? 9999) - (b.accuracyM ?? 9999);
  });
  return candidates[0];
}

/**
 * Actively acquires a fresh position by racing GMS-free Android LocationManager
 * (Fused + Network + GPS) against `expo-location` Balanced.
 *
 * On mainland China Android phones, GMS network location is blocked indoors
 * while Android's system LocationManager (Samsung/Xiaomi/Huawei/OPPO/Vivo NLP)
 * resolves in ~0.5–2s. Racing both makes both China ROMs and Pixel/iOS fast.
 */
export async function acquireFreshLocation(timeoutMs = NATIVE_LIVE_TIMEOUT_MS): Promise<{
  position: Location.LocationObject;
  live: boolean;
  ageMs: number;
  provider?: string;
} | null> {
  if (!(await hasForegroundLocationGrant())) return null;
  if (!(await isLocationServicesOn())) return null;

  const racers: Array<
    Promise<{
      position: Location.LocationObject;
      live: boolean;
      ageMs: number;
      provider?: string;
    } | null>
  > = [];

  if (Platform.OS === 'android') {
    racers.push(
      getNativeFreshLocation(timeoutMs)
        .then((fix) => {
          if (!fix) return null;
          const loc = toLocationObject(fix);
          if (!loc) return null;
          return {
            position: loc,
            live: fix.source === 'native_live',
            ageMs: fix.ageMs ?? Math.max(0, Date.now() - loc.timestamp),
            provider: fix.provider ?? 'native',
          };
        })
        .catch(() => null),
    );
  }

  racers.push(
    withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      Math.min(timeoutMs, EXPO_BALANCED_TIMEOUT_MS),
      'expo_balanced',
    )
      .then((position) => {
        if (position.coords.latitude === 0 && position.coords.longitude === 0) return null;
        return {
          position,
          live: true,
          ageMs: Math.max(0, Date.now() - position.timestamp),
          provider: Platform.OS === 'android' ? 'gms_fused' : 'corelocation',
        };
      })
      .catch(() => null),
  );

  // Settle as soon as ANY racer delivers a live fix; don't wait for a dead GMS racer to time out!
  return new Promise((resolve) => {
    let remaining = racers.length;
    let settled = false;
    let cachedFallback: {
      position: Location.LocationObject;
      live: boolean;
      ageMs: number;
      provider?: string;
    } | null = null;

    for (const racer of racers) {
      void racer.then((result) => {
        remaining -= 1;
        if (settled) return;
        if (result && result.live) {
          settled = true;
          resolve(result);
          return;
        }
        if (result && !cachedFallback) {
          cachedFallback = result;
        }
        if (remaining === 0) {
          settled = true;
          resolve(cachedFallback);
        }
      });
    }
  });
}

/**
 * Best available position for snapshot syncs, geofence creation and refresh ticks.
 * Uses a fast fresh cache if under 90s, otherwise runs the parallel native+Expo race,
 * and degrades cleanly to the best last-known cache up to 30 minutes old.
 */
export async function getBestAvailablePosition(
  options: { forceFresh?: boolean } = {},
): Promise<(Location.LocationObject & { provider?: string; source?: 'live' | 'cached' }) | null> {
  try {
    if (!(await hasForegroundLocationGrant())) return null;

    if (!options.forceFresh) {
      const instant = await getLastKnownBest(INSTANT_CACHE_MS);
      if (instant && (instant.accuracyM ?? 999) <= 200) {
        return {
          coords: {
            latitude: instant.lat,
            longitude: instant.lng,
            altitude: null,
            accuracy: instant.accuracyM ?? null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
          },
          timestamp: Date.now() - instant.ageMs,
          provider: instant.provider,
          source: 'cached',
        };
      }
    }

    const fresh = await acquireFreshLocation(NATIVE_LIVE_TIMEOUT_MS);
    if (fresh) {
      return Object.assign(fresh.position, {
        provider: fresh.provider,
        source: fresh.live ? ('live' as const) : ('cached' as const),
      });
    }

    const fallback = await getLastKnownBest(FALLBACK_CACHE_MS);
    if (fallback) {
      return {
        coords: {
          latitude: fallback.lat,
          longitude: fallback.lng,
          altitude: null,
          accuracy: fallback.accuracyM ?? null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now() - fallback.ageMs,
        provider: fallback.provider,
        source: 'cached',
      };
    }

    return null;
  } catch (error) {
    console.warn('[device] position read failed', error);
    return null;
  }
}

/**
 * Location policy for explicit "where am I" / tool queries.
 * Fresh cache (<90s) answers instantly; otherwise live race; otherwise cache (<30min).
 */
export async function getLocationForAnswer(
  options: { forceFresh?: boolean } = {},
): Promise<LocationAnswer | null> {
  if (!(await hasForegroundLocationGrant())) return null;

  if (!options.forceFresh) {
    const instant = await getLastKnownBest(INSTANT_CACHE_MS);
    if (instant) return instant;
  }

  const fresh = await acquireFreshLocation(NATIVE_LIVE_TIMEOUT_MS);
  if (fresh) {
    return {
      lat: fresh.position.coords.latitude,
      lng: fresh.position.coords.longitude,
      accuracyM: fresh.position.coords.accuracy ?? undefined,
      provider: fresh.provider,
      source: fresh.live ? 'live' : 'cached',
      ageMs: fresh.ageMs,
      activeFailed: !fresh.live,
    };
  }

  const fallback = await getLastKnownBest(FALLBACK_CACHE_MS);
  if (fallback) {
    return { ...fallback, activeFailed: true };
  }

  return null;
}

/** Agent-facing location read; uses the active-first GMS-free policy above. */
export async function getPreciseLocation(): Promise<{
  lat: number;
  lng: number;
  accuracyM?: number;
  provider?: string;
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
    provider: answer.provider,
    source: answer.source === 'live' ? 'gps' : 'cached',
    ageMs: answer.ageMs,
    activeFailed: answer.activeFailed,
  };
}

/** Full diagnostic readout including native Android LocationManager providers. */
export async function diagnoseLocation(): Promise<string> {
  const startedAt = Date.now();
  const [nativeState, expoPerm, services, last] = await Promise.all([
    Platform.OS === 'android' ? getLocationProvidersState() : Promise.resolve(null),
    Location.getForegroundPermissionsAsync().catch(() => null),
    isLocationServicesOn(),
    getLastKnownBest(DIAGNOSTIC_CACHE_MAX_AGE_MS),
  ]);

  const granted = nativeState
    ? nativeState.fineGranted || nativeState.coarseGranted
    : expoPerm?.granted === true;
  const grantLabel = !granted
    ? '未授权'
    : nativeState?.backgroundGranted
      ? '始终允许'
      : '仅使用时';

  const fresh = granted && services ? await acquireFreshLocation(10_000) : null;
  const elapsedMs = Date.now() - startedAt;

  const providerSummary = nativeState
    ? `Native[Fused:${nativeState.fusedEnabled ? '开' : '关'} Network:${nativeState.networkEnabled ? '开' : '关'} GPS:${nativeState.gpsEnabled ? '开' : '关'} 监听:${nativeState.watching ? '开' : '关'}]`
    : '非 Android';

  const liveLabel = fresh
    ? `${fresh.position.coords.latitude.toFixed(5)}, ${fresh.position.coords.longitude.toFixed(5)} (±${Math.round(fresh.position.coords.accuracy ?? 0)}m, ${fresh.provider ?? 'native'}, ${elapsedMs}ms)`
    : granted && services
      ? `超时失败 (${elapsedMs}ms)`
      : '跳过（未授权或总开关已关）';

  const lastLabel = last
    ? `${last.lat.toFixed(5)}, ${last.lng.toFixed(5)} (${Math.round(last.ageMs / 1000)}s前, ${last.provider ?? 'cache'})`
    : '无';

  return [
    `权限 ${grantLabel}`,
    `定位总开关 ${services ? '开' : '关'}`,
    providerSummary,
    `最近缓存 ${lastLabel}`,
    `本次实时获取 ${liveLabel}`,
  ].join(' · ');
}

export type HealthSummary = {
  sleepHours?: number;
  hrvMs?: number;
  restingHeartRate?: number;
  stepsToday?: number;
  source: 'snapshot' | 'native_sensors';
  unavailable?: boolean;
};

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

export type CurrentCityResult =
  | {
      status: 'ok';
      city?: string;
      district?: string;
      address?: string;
      placeName?: string;
      lat: number;
      lng: number;
      provider?: string;
    }
  | { status: 'permission_required' }
  | { status: 'services_disabled' }
  | { status: 'no_fix' };

/**
 * Current city/district resolved live with Amap + native Android Geocoder fallback.
 * Returns a discriminated union so callers NEVER misreport missing permission as "not a permission issue".
 */
export async function readCurrentCityDetailed(): Promise<CurrentCityResult> {
  if (!(await hasForegroundLocationGrant())) {
    return { status: 'permission_required' };
  }
  if (!(await isLocationServicesOn())) {
    return { status: 'services_disabled' };
  }

  const answer = await getLocationForAnswer();
  if (!answer) return { status: 'no_fix' };

  const resolved = await resolveLocation({ lat: answer.lat, lng: answer.lng }).catch(() => null);
  if (resolved?.found) {
    return {
      status: 'ok',
      city: resolved.city,
      district: resolved.district,
      address: resolved.address,
      placeName: resolved.poiName,
      lat: answer.lat,
      lng: answer.lng,
      provider: answer.provider,
    };
  }

  // Fallback to Android built-in Geocoder when backend/Amap is unreachable
  if (Platform.OS === 'android') {
    const nativeGeo = await reverseGeocodeNative(answer.lat, answer.lng).catch(() => null);
    if (nativeGeo?.found) {
      return {
        status: 'ok',
        city: nativeGeo.city,
        district: nativeGeo.district,
        address: nativeGeo.address,
        placeName: nativeGeo.poiName,
        lat: answer.lat,
        lng: answer.lng,
        provider: answer.provider,
      };
    }
  }

  return {
    status: 'ok',
    address: `${answer.lat.toFixed(5)}, ${answer.lng.toFixed(5)}`,
    lat: answer.lat,
    lng: answer.lng,
    provider: answer.provider,
  };
}

/** Convenience wrapper retained for legacy callers. */
export async function readCurrentCity(): Promise<{
  city?: string;
  district?: string;
  address?: string;
  placeName?: string;
} | null> {
  const res = await readCurrentCityDetailed();
  if (res.status !== 'ok') return null;
  return {
    city: res.city,
    district: res.district,
    address: res.address,
    placeName: res.placeName,
  };
}

export function readHealthSummary(): HealthSummary {
  const snapshot = useContextStore.getState().snapshot;
  const health = snapshot.health;
  const stepsToday = snapshot.motion?.todaySteps ?? health?.stepsToday;
  const summary: HealthSummary = {
    sleepHours: health?.lastNightSleepHours ?? undefined,
    hrvMs: health?.hrvMs ?? undefined,
    restingHeartRate: health?.restingHeartRate ?? undefined,
    stepsToday,
    source: 'native_sensors',
  };
  const hasAnything =
    summary.sleepHours !== undefined ||
    summary.hrvMs !== undefined ||
    summary.restingHeartRate !== undefined ||
    (summary.stepsToday !== undefined && summary.stepsToday >= 0);
  if (!hasAnything) summary.unavailable = true;
  return summary;
}

export async function syncHealthSnapshot(): Promise<{
  updated: boolean;
  stepsToday?: number;
  sedentaryMinutes?: number;
  activeCaloriesKcal?: number;
  distanceKm?: number;
  restingHeartRate?: number;
  currentActivity?: string;
}> {
  const motion = await getNativeMotionSnapshot();
  if (!motion?.permissionGranted) {
    return { updated: false };
  }

  let daily = getDailyMotionState();
  if (motion.totalStepsSinceBoot !== null) {
    daily = recordBootSteps(motion.totalStepsSinceBoot);
  }
  const store = useContextStore.getState();
  const stepsToday = Math.max(daily.todaySteps ?? 0, store.snapshot.motion?.todaySteps ?? 0);
  const activeCaloriesKcal = Math.round(stepsToday * 0.04);
  const distanceKm = Number(((stepsToday * 0.72) / 1000).toFixed(2));

  let restingHeartRate: number | undefined;
  if (motion.hasHeartRateSensor && motion.bodySensorsGranted) {
    const hr = await sampleHeartRate();
    if (hr.ok && typeof hr.bpm === 'number') {
      restingHeartRate = hr.bpm;
    }
  }

  const nextHealth = {
    ...store.snapshot.health,
    stepsToday,
    ...(restingHeartRate !== undefined ? { restingHeartRate } : {}),
  };

  useContextStore.getState().setSnapshot({
    motion: {
      ...(store.snapshot.motion ?? {
        currentActivity: 'stationary',
        activityConfidence: 'medium',
        todaySteps: 0,
      }),
      currentActivity: motion.inferredActivity,
      todaySteps: stepsToday,
      activeCaloriesKcal,
      sedentaryMinutes: store.snapshot.motion?.sedentaryMinutes ?? 0,
    },
    health: nextHealth,
  });

  return {
    updated: true,
    stepsToday,
    sedentaryMinutes: store.snapshot.motion?.sedentaryMinutes ?? 0,
    activeCaloriesKcal,
    distanceKm,
    restingHeartRate,
    currentActivity: motion.inferredActivity,
  };
}
