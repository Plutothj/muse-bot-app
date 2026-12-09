import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { recordContextEvent } from '@/src/services/context/ContextSync';
import { useContextStore } from '@/src/store/useContextStore';
import type { PlaceSemanticTag } from '@/src/types/context';

/**
 * Background geofencing.
 *
 * The spec is explicit about what NOT to do here: no continuous high-accuracy
 * GPS in the background. System geofences wake the app only when the user
 * crosses a boundary, which is what makes "left home, it is about to rain" and
 * "near the supermarket, remember the coffee beans" cheap enough to run always.
 *
 * Fences are user-defined (home / office / gym / supermarket) because a semantic
 * tag without a location is useless, and coordinates are the one thing the app
 * cannot guess.
 */

export const GEOFENCE_TASK = 'muse-geofence';

const STORAGE_KEY = 'muse-geofences';

export type Geofence = {
  id: string;
  label: string;
  tag: PlaceSemanticTag;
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

export async function upsertGeofence(input: Omit<Geofence, 'id'> & { id?: string }): Promise<Geofence> {
  const fences = listGeofences();
  const fence: Geofence = { ...input, id: input.id ?? `fence-${Date.now()}` };
  const next = [...fences.filter((item) => item.id !== fence.id), fence];
  saveGeofences(next);
  await syncGeofencesToSystem();
  return fence;
}

export async function removeGeofence(id: string): Promise<void> {
  saveGeofences(listGeofences().filter((fence) => fence.id !== id));
  await syncGeofencesToSystem();
}

/**
 * Pushes the current fence list to the OS.
 *
 * `startGeofencingAsync` is idempotent by task name: calling it again replaces
 * the region set, which is exactly what an edit needs.
 */
export async function syncGeofencesToSystem(
  /**
   * When false, an existing background grant is used but a missing one is NOT
   * requested. Cold-start restore passes false: the app must never raise a
   * system permission dialog before the user has asked for the feature.
   */
  options: { requestPermission?: boolean } = {},
): Promise<{ ok: boolean; count: number; message: string }> {
  if (Platform.OS === 'web') return { ok: false, count: 0, message: 'Web 预览不支持地理围栏' };
  const requestPermission = options.requestPermission ?? true;

  const fences = listGeofences();
  if (fences.length === 0) {
    const started = await TaskManager.isTaskRegisteredAsync(GEOFENCE_TASK).catch(() => false);
    if (started) await Location.stopGeofencingAsync(GEOFENCE_TASK).catch(() => undefined);
    return { ok: true, count: 0, message: '已清除所有围栏' };
  }

  // Background location is a separate grant from foreground on both platforms.
  // Read the current state first; only prompt when the caller explicitly allows
  // it (an edit made in settings, never a cold start).
  const current = await Location.getBackgroundPermissionsAsync().catch(() => null);
  let granted = current?.granted ?? false;
  if (!granted && requestPermission) {
    const requested = await Location.requestBackgroundPermissionsAsync().catch(() => null);
    granted = requested?.granted ?? false;
  }
  if (!granted) {
    return {
      ok: false,
      count: fences.length,
      message: requestPermission
        ? '需要在系统设置里允许「始终」定位，围栏才能在后台生效'
        : '后台定位未授权，围栏暂未生效（可在设置里开启）',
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
    return { ok: true, count: regions.length, message: `已注册 ${regions.length} 个围栏` };
  } catch (error) {
    return {
      ok: false,
      count: 0,
      message: error instanceof Error ? error.message : '围栏注册失败',
    };
  }
}

/**
 * Task body.
 *
 * Defined at module scope so it exists when the OS relaunches the app headless
 * to deliver a transition. Everything it needs is read from storage.
 */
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

  // Report the device's real position, not the fence centre. The fence is a
  // boundary, not a location: using its midpoint made the cloud snapshot sit
  // at a point the user may be hundreds of metres from.
  let coords: { lat: number; lng: number } | null = null;
  try {
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    coords = { lat: position.coords.latitude, lng: position.coords.longitude };
  } catch {
    // Task may run headless with no GPS fix; the fence tag still applies.
  }

  try {
    recordContextEvent([
      {
        eventId: `geo-${identifier}-${Date.now()}`,
        // The union type in types/context.ts matches this literal set.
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
            // Honour the user's precision setting: a fence transition must not
            // silently upgrade them to exact location tracking.
            // Headless launch may not have a hydrated store; 'city' is the
            // safe default because it keeps the feature usable without
            // persisting a raw coordinate.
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
    // Throwing here would fail the OS task and might disable it.
    console.warn('[geofence] event enqueue failed', taskError);
  }
});

/** Convenience for the settings screen: use the current position as a fence. */
export async function geofenceAtCurrentLocation(input: {
  label: string;
  tag: PlaceSemanticTag;
  radius?: number;
}): Promise<{ ok: boolean; message: string }> {
  const permission = await Location.requestForegroundPermissionsAsync().catch(() => null);
  if (!permission?.granted) return { ok: false, message: '需要定位权限' };

  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    await upsertGeofence({
      label: input.label,
      tag: input.tag,
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      radius: input.radius ?? 150,
      notifyOnEnter: true,
      notifyOnExit: input.tag === 'home',
    });
    return { ok: true, message: `已保存「${input.label}」围栏` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '定位失败' };
  }
}

/** Re-registers fences at startup so an update or reboot restores them. */
/**
 * Re-registers saved fences on launch.
 *
 * Never prompts: a cold start must be permission-dialog-free. If the grant is
 * missing the fences simply stay dormant until the user enables background
 * location from settings, which calls `syncGeofencesToSystem({requestPermission:
 * true})`.
 */
export async function restoreGeofences(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (listGeofences().length === 0) return;
  await syncGeofencesToSystem({ requestPermission: false });
}
