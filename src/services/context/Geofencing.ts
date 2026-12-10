import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import { gcj02ToWgs84 } from '@/src/services/context/geo';
import { getBestAvailablePosition, hasForegroundLocationGrant } from '@/src/services/device/liveSensors';
import { useContextStore } from '@/src/store/useContextStore';
import type { PlaceSemanticTag } from '@/src/types/context';

export const DEFAULT_PLACE_RADIUS: Record<string, number> = {
  home: 200,
  office: 250,
  gym: 200,
  default: 200,
};

/**
 * Background geofencing with CRS normalization.
 *
 * All stored geofences are normalized to **WGS-84** on Android (matching
 * Android GPS & LocationManager). Callers passing coordinates from Amap search
 * (`crs: 'gcj02'`) are automatically converted via `gcj02ToWgs84`, eliminating
 * the 300–600m China offset that used to break 150m home/office fences.
 *
 * System `Location.startGeofencingAsync` (GMS) is registered best-effort; on
 * mainland China ROMs where GMS GeofencingClient is unavailable or frozen,
 * our native `AndroidLocationProvider` distance-gated watch +
 * `locationTransitions.ts` evaluates these exact same fences without GMS.
 */

export const GEOFENCE_TASK = 'muse-geofence';

const STORAGE_KEY = 'muse-geofences';

export type Geofence = {
  id: string;
  label: string;
  tag: PlaceSemanticTag;
  /** Always stored in device CRS (WGS-84 on Android, GCJ-02 on iOS). */
  latitude: number;
  longitude: number;
  radius: number;
  /** Notified on entry (e.g. supermarket checklist). */
  notifyOnEnter: boolean;
  /** Notified on exit (e.g. weather check when leaving home). */
  notifyOnExit: boolean;
};

function storage() {
  const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
  return createMMKV({ id: 'muse-geofence' });
}

export function listGeofences(): Geofence[] {
  try {
    const raw = storage().getString(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Geofence[]) : [];
  } catch {
    return [];
  }
}

function saveGeofences(fences: Geofence[]): void {
  storage().set(STORAGE_KEY, JSON.stringify(fences));
}

export async function upsertGeofence(
  input: Omit<Geofence, 'id'> & { id?: string; crs?: 'wgs84' | 'gcj02' },
): Promise<Geofence> {
  const { crs, ...rest } = input;
  let latitude = rest.latitude;
  let longitude = rest.longitude;

  // Amap returns GCJ-02, while Android GPS/geofences operate in WGS-84.
  if (Platform.OS === 'android' && crs === 'gcj02') {
    const converted = gcj02ToWgs84(latitude, longitude);
    latitude = converted.lat;
    longitude = converted.lng;
  }

  const fences = listGeofences();
  const fence: Geofence = {
    ...rest,
    latitude,
    longitude,
    id: rest.id ?? `fence-${Date.now()}`,
  };
  const next = [...fences.filter((item) => item.id !== fence.id), fence];
  saveGeofences(next);
  await syncGeofencesToSystem({ requestPermission: false });
  return fence;
}

export async function removeGeofence(id: string): Promise<void> {
  saveGeofences(listGeofences().filter((fence) => fence.id !== id));
  await syncGeofencesToSystem({ requestPermission: false });
}

/**
 * Registers the saved fence list with OS geofencing (best-effort on Android
 * when GMS is present; native distance-gated transitions always remain active).
 */
export async function syncGeofencesToSystem(
  options: { requestPermission?: boolean } = {},
): Promise<{ ok: boolean; count: number; message: string }> {
  if (Platform.OS === 'web') return { ok: false, count: 0, message: 'Web 预览不支持地理围栏' };
  const requestPermission = options.requestPermission ?? false;

  const fences = listGeofences();
  if (fences.length === 0) {
    const started = await TaskManager.isTaskRegisteredAsync(GEOFENCE_TASK).catch(() => false);
    if (started) await Location.stopGeofencingAsync(GEOFENCE_TASK).catch(() => undefined);
    return { ok: true, count: 0, message: '已清除所有围栏' };
  }

  const fgGranted = await hasForegroundLocationGrant();
  if (!fgGranted) {
    return {
      ok: false,
      count: fences.length,
      message: '尚未授予位置权限，请先开启定位权限后再同步围栏',
    };
  }

  const currentBg = await Location.getBackgroundPermissionsAsync().catch(() => null);
  let bgGranted = currentBg?.granted ?? false;
  if (!bgGranted && requestPermission) {
    const requested = await Location.requestBackgroundPermissionsAsync().catch(() => null);
    bgGranted = requested?.granted ?? false;
  }
  if (!bgGranted) {
    return {
      ok: true,
      count: fences.length,
      message: `已保存 ${fences.length} 个围栏（前台移动时实时生效；升级「始终允许」后可后台自动唤醒）`,
    };
  }

  const regions = fences.map((fence) => ({
    identifier: fence.id,
    latitude: fence.latitude,
    longitude: fence.longitude,
    radius: fence.radius,
    notifyOnEnter: fence.notifyOnEnter,
    notifyOnExit: fence.notifyOnExit,
  }));

  try {
    await Location.startGeofencingAsync(GEOFENCE_TASK, regions);
    return { ok: true, count: regions.length, message: `已同步 ${regions.length} 个后台围栏` };
  } catch {
    // Mainland China ROMs without GMS often throw here; our native LocationManager
    // watcher + locationTransitions.ts handles these exact fences without GMS.
    return {
      ok: true,
      count: regions.length,
      message: `已启用 ${regions.length} 个本地低功耗围栏（不依赖 Google 服务）`,
    };
  }
}

TaskManager.defineTask(GEOFENCE_TASK, async ({ data, error }) => {
  if (error) {
    console.warn('[geofence] task error', error);
    return;
  }

  const payload = data as
    | { eventType?: number; region?: { identifier?: string } }
    | undefined;
  if (!payload) return;

  const identifier = payload.region?.identifier ?? '';
  const fence = listGeofences().find((item) => item.id === identifier);
  const isEnter = payload.eventType === Location.GeofencingEventType.Enter;
  const eventType = isEnter ? 'geofence.enter' : 'geofence.exit';

  let coords: { lat: number; lng: number } | null = null;
  try {
    const position = await getBestAvailablePosition();
    if (position) {
      coords = { lat: position.coords.latitude, lng: position.coords.longitude };
    }
  } catch {
    // Headless fallback: fence metadata still applies.
  }

  try {
    await recordContextEvent([
      {
        eventId: `geo-${identifier}-${Date.now()}`,
        type: eventType as never,
        occurredAt: new Date().toISOString(),
        payload: {
          fenceId: identifier,
          label: fence?.label ?? identifier,
          placeTag: fence?.tag ?? 'unknown',
          lat: coords?.lat,
          lng: coords?.lng,
        },
        snapshotDelta: {
          location: {
            precision: (() => {
              try {
                return useContextStore.getState().settings.locationPrecision;
              } catch {
                return 'city' as const;
              }
            })(),
            lat: coords?.lat,
            lng: coords?.lng,
            placeTag: fence?.tag ?? 'unknown',
            placeName: fence?.label,
            isMoving: !isEnter,
          },
        },
      },
    ]);
  } catch (taskError) {
    console.warn('[geofence] event enqueue failed', taskError);
  }
});

/** Convenience for settings: captures current real position via GMS-free native provider. */
export async function geofenceAtCurrentLocation(input: {
  label: string;
  tag: PlaceSemanticTag;
  radius?: number;
}): Promise<{ ok: boolean; code?: 'permission_required' | 'no_fix'; message: string; fence?: Geofence }> {
  const granted = await hasForegroundLocationGrant();
  if (!granted) {
    return { ok: false, code: 'permission_required', message: '请先开启位置权限' };
  }

  const position = await getBestAvailablePosition({ forceFresh: true });
  if (!position) {
    return {
      ok: false,
      code: 'no_fix',
      message: '暂时未能获取当前坐标，请确认手机「位置信息」总开关已开启后重试',
    };
  }

  const fence = await upsertGeofence({
    id: `fence-${input.tag}`,
    label: input.label,
    tag: input.tag,
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    crs: Platform.OS === 'android' ? 'wgs84' : 'gcj02',
    radius: input.radius ?? 150,
    notifyOnEnter: true,
    notifyOnExit: input.tag === 'home' || input.tag === 'office',
  });
  return {
    ok: true,
    fence,
    message: `已保存「${input.label}」围栏（${position.coords.latitude.toFixed(4)}, ${position.coords.longitude.toFixed(4)}）`,
  };
}

/**
 * Fetches learned/remembered places from `/v1/places` and derives clean
 * default-radius geofences without requiring manual user setup or conflicting lists.
 */
export async function syncGeofencesFromLearnedPlaces(): Promise<Geofence[]> {
  if (Platform.OS === 'web') return [];
  try {
    const payload = await apiFetch<{
      places?: Array<{
        key: string;
        label: string;
        address?: string;
        lat: number;
        lng: number;
        defaultRadius?: number;
      }>;
    }>('/v1/places');
    const learned = payload.places ?? [];
    const next: Geofence[] = [];
    for (const place of learned) {
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
      const bareKey = place.key.replace(/^place:/, '').toLowerCase();
      const tag: PlaceSemanticTag =
        bareKey === 'home' || bareKey === 'office' || bareKey === 'gym' || bareKey === 'supermarket'
          ? bareKey
          : 'custom';
      const coords = Platform.OS === 'android' ? gcj02ToWgs84(place.lat, place.lng) : { lat: place.lat, lng: place.lng };
      const radius = place.defaultRadius ?? DEFAULT_PLACE_RADIUS[bareKey] ?? DEFAULT_PLACE_RADIUS.default;
      next.push({
        id: `fence-${bareKey}`,
        label: place.label || bareKey,
        tag,
        latitude: coords.lat,
        longitude: coords.lng,
        radius,
        notifyOnEnter: true,
        notifyOnExit: tag === 'home' || tag === 'office',
      });
    }
    saveGeofences(next);
    await syncGeofencesToSystem({ requestPermission: false });
    return next;
  } catch {
    return listGeofences();
  }
}

/** Refreshes learned-place geofences at startup without ever prompting a permission dialog. */
export async function restoreGeofences(): Promise<void> {
  if (Platform.OS === 'web') return;
  await syncGeofencesFromLearnedPlaces();
}
