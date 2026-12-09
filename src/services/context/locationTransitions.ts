import { createMMKV } from 'react-native-mmkv';

import { listLocalNotifications } from '@/src/db/localNotifications';
import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import { isDeviceChannelConnected } from '@/src/services/context/DeviceChannel';
import { listGeofences, type Geofence } from '@/src/services/context/Geofencing';
import { decideProactive } from '@/src/services/context/ProactiveEngine';
import { deliverProactiveMessage } from '@/src/services/context/deliverProactive';
import { distanceMeters } from '@/src/services/context/geo';
import { useContextStore } from '@/src/store/useContextStore';
import type { ContextEventEnvelope, PlaceSemanticTag } from '@/src/types/context';

/**
 * Edge location transition detector.
 *
 * Why this exists:
 *  - On mainland China Android phones, Google Play Services GeofencingClient
 *    often fails or stays dormant indefinitely.
 *  - Previously, `syncDeviceSnapshot()` only overwrote `snapshot.location` and
 *    NEVER emitted `geofence.enter`, `geofence.exit`, `location.city_changed` or
 *    `location.significant_move` when the user actually moved!
 *
 * This module compares every real fix against the persisted anchor + saved
 * geofences (with anti-jitter hysteresis) and emits genuine semantic transitions
 * to BOTH the local ProactiveEngine and cloud `/v1/context/events`.
 */

const STORAGE_KEY = 'muse-location-transition-state';
/** Minimum distance move to emit `location.significant_move`. */
const SIGNIFICANT_MOVE_METERS = 250;
/** Minimum gap between two `location.significant_move` events. */
const SIGNIFICANT_MOVE_COOLDOWN_MS = 10 * 60_000;

type PersistedLocationState = {
  lat: number;
  lng: number;
  city?: string;
  district?: string;
  placeTag: PlaceSemanticTag;
  placeName?: string;
  activeFenceIds: string[];
  lastSignificantMoveAt: number;
  updatedAt: number;
};

let storageInstance: ReturnType<typeof createMMKV> | null = null;
function storage() {
  if (!storageInstance) {
    storageInstance = createMMKV({ id: 'muse-location-transitions' });
  }
  return storageInstance;
}

function loadState(): PersistedLocationState | null {
  try {
    const raw = storage().getString(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PersistedLocationState) : null;
  } catch {
    return null;
  }
}

function saveState(state: PersistedLocationState): void {
  try {
    storage().set(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal.
  }
}

function normalizeCity(city?: string): string {
  return (city ?? '').trim().replace(/市$/, '');
}

/** Finds the closest saved geofence containing this WGS-84 coordinate. */
export function matchSavedGeofence(
  lat: number,
  lng: number,
  fences: Geofence[] = listGeofences(),
): { fence: Geofence; distance: number } | null {
  let best: { fence: Geofence; distance: number } | null = null;
  for (const fence of fences) {
    const dist = distanceMeters({ lat, lng }, { lat: fence.latitude, lng: fence.longitude });
    if (dist <= fence.radius && (!best || dist < best.distance)) {
      best = { fence, distance: dist };
    }
  }
  return best;
}

export type TransitionEvaluation = {
  matchedFence: Geofence | null;
  emittedEvents: ContextEventEnvelope[];
  isMoving: boolean;
};

/** Reads local-only SQLite parcel pickup codes extracted from notifications in the last 48h. */
async function readRecentLocalParcels(): Promise<{ count: number; codes: string[] }> {
  try {
    const recent = await listLocalNotifications(40);
    const cutoff = Date.now() - 48 * 3600_000;
    const seenCodes = new Set<string>();
    let count = 0;
    for (const item of recent) {
      if (item.category !== 'parcel') continue;
      const postedMs = Date.parse(item.postedAt);
      if (Number.isFinite(postedMs) && postedMs < cutoff) continue;
      count += 1;
      const payload = (item.payload ?? {}) as { code?: unknown };
      if (typeof payload.code === 'string' && payload.code.trim()) {
        seenCodes.add(payload.code.trim());
      }
    }
    return { count, codes: [...seenCodes].slice(0, 3) };
  } catch {
    return { count: 0, codes: [] };
  }
}

/**
 * Evaluates a real location fix against previous state & user geofences.
 * Emits enter/exit/city-change/significant-move events cleanly without jitter.
 */
export async function evaluateLocationTransition(input: {
  lat: number;
  lng: number;
  accuracyM?: number;
  city?: string;
  district?: string;
  placeTag?: PlaceSemanticTag;
  placeName?: string;
}): Promise<TransitionEvaluation> {
  const store = useContextStore.getState();
  const prev = loadState();
  const fences = listGeofences();
  const now = Date.now();

  // Compute active fences with exit hysteresis so indoor GPS wobble never flaps.
  const prevActiveSet = new Set(prev?.activeFenceIds ?? []);
  const nextActiveFences: Geofence[] = [];
  let closestInside: { fence: Geofence; distance: number } | null = null;

  for (const fence of fences) {
    const dist = distanceMeters(
      { lat: input.lat, lng: input.lng },
      { lat: fence.latitude, lng: fence.longitude },
    );
    const wasInside = prevActiveSet.has(fence.id);
    // Hysteresis buffer: leave requires clearing radius + max(50m, 25% of radius) + accuracy margin
    const exitThreshold =
      fence.radius + Math.max(50, Math.round(fence.radius * 0.25)) + Math.min(input.accuracyM ?? 0, 60);

    const isInside = wasInside ? dist <= exitThreshold : dist <= fence.radius;
    if (isInside) {
      nextActiveFences.push(fence);
      if (!closestInside || dist < closestInside.distance) {
        closestInside = { fence, distance: dist };
      }
    }
  }

  const nextActiveIds = nextActiveFences.map((f) => f.id);
  const nextActiveSet = new Set(nextActiveIds);

  const effectivePlaceTag: PlaceSemanticTag =
    closestInside?.fence.tag ?? input.placeTag ?? prev?.placeTag ?? 'unknown';
  const effectivePlaceName =
    closestInside?.fence.label ?? input.placeName ?? prev?.placeName;
  const effectiveCity = input.city ?? prev?.city;
  const effectiveDistrict = input.district ?? prev?.district;

  const movedMeters = prev
    ? distanceMeters({ lat: prev.lat, lng: prev.lng }, { lat: input.lat, lng: input.lng })
    : 0;
  const isMoving = movedMeters >= 80 && nextActiveIds.length === 0;

  const emitted: ContextEventEnvelope[] = [];
  const canEmitProactive =
    !store.settings.hiddenMode && store.settings.locationPrecision !== 'off';

  if (prev && canEmitProactive) {
    // 1. Geofence ENTER transitions (enrich home arrival with local parcel codes)
    for (const fence of nextActiveFences) {
      if (prevActiveSet.has(fence.id) || !fence.notifyOnEnter) continue;
      const parcels = fence.tag === 'home' ? await readRecentLocalParcels() : { count: 0, codes: [] };
      emitted.push(
        envelope(
          'geofence.enter',
          {
            fenceId: fence.id,
            label: fence.label,
            placeTag: fence.tag,
            lat: input.lat,
            lng: input.lng,
            city: effectiveCity,
            ...(parcels.count > 0
              ? {
                  parcels: parcels.count,
                  pickupCode: parcels.codes.length > 0 ? parcels.codes.join('、') : undefined,
                }
              : {}),
          },
          {
            location: {
              precision: store.settings.locationPrecision,
              lat: store.settings.locationPrecision === 'exact' ? input.lat : undefined,
              lng: store.settings.locationPrecision === 'exact' ? input.lng : undefined,
              city: effectiveCity,
              district: effectiveDistrict,
              placeTag: fence.tag,
              placeName: fence.label,
              isMoving: false,
            },
          },
        ),
      );
    }

    // 2. Geofence EXIT transitions
    for (const oldId of prev.activeFenceIds) {
      if (nextActiveSet.has(oldId)) continue;
      const exited = fences.find((f) => f.id === oldId);
      if (!exited || !exited.notifyOnExit) continue;
      emitted.push(
        envelope(
          'geofence.exit',
          {
            fenceId: exited.id,
            label: exited.label,
            placeTag: exited.tag,
            lat: input.lat,
            lng: input.lng,
            city: effectiveCity,
          },
          {
            location: {
              precision: store.settings.locationPrecision,
              lat: store.settings.locationPrecision === 'exact' ? input.lat : undefined,
              lng: store.settings.locationPrecision === 'exact' ? input.lng : undefined,
              city: effectiveCity,
              district: effectiveDistrict,
              placeTag: effectivePlaceTag,
              placeName: effectivePlaceName,
              isMoving: true,
            },
          },
        ),
      );
    }

    // 3. Cross-city transition
    const prevCity = normalizeCity(prev.city);
    const nextCity = normalizeCity(effectiveCity);
    if (prevCity && nextCity && prevCity !== nextCity) {
      emitted.push(
        envelope(
          'location.city_changed',
          {
            from: prev.city,
            to: effectiveCity,
            lat: input.lat,
            lng: input.lng,
          },
          {
            location: {
              precision: store.settings.locationPrecision,
              lat: store.settings.locationPrecision === 'exact' ? input.lat : undefined,
              lng: store.settings.locationPrecision === 'exact' ? input.lng : undefined,
              city: effectiveCity,
              district: effectiveDistrict,
              placeTag: effectivePlaceTag,
              placeName: effectivePlaceName,
              isMoving: true,
            },
          },
        ),
      );
    }

    // 4. Meaningful movement without a fence event (e.g. arrived at a new place >= 250m away)
    if (
      emitted.length === 0 &&
      movedMeters >= SIGNIFICANT_MOVE_METERS &&
      now - (prev.lastSignificantMoveAt ?? 0) >= SIGNIFICANT_MOVE_COOLDOWN_MS
    ) {
      emitted.push(
        envelope(
          'location.significant_move',
          {
            distanceMeters: Math.round(movedMeters),
            fromPlace: prev.placeName,
            toPlace: effectivePlaceName,
            placeTag: effectivePlaceTag,
            city: effectiveCity,
            district: effectiveDistrict,
            lat: input.lat,
            lng: input.lng,
          },
          {
            location: {
              precision: store.settings.locationPrecision,
              lat: store.settings.locationPrecision === 'exact' ? input.lat : undefined,
              lng: store.settings.locationPrecision === 'exact' ? input.lng : undefined,
              city: effectiveCity,
              district: effectiveDistrict,
              placeTag: effectivePlaceTag,
              placeName: effectivePlaceName,
              isMoving: true,
            },
          },
        ),
      );
    }
  }

  saveState({
    lat: input.lat,
    lng: input.lng,
    city: effectiveCity,
    district: effectiveDistrict,
    placeTag: effectivePlaceTag,
    placeName: effectivePlaceName,
    activeFenceIds: nextActiveIds,
    lastSignificantMoveAt:
      emitted.some((e) => e.type === 'location.significant_move')
        ? now
        : (prev?.lastSignificantMoveAt ?? 0),
    updatedAt: now,
  });

  if (emitted.length > 0) {
    // Queue & push upstream so `muse-bot`'s cloud proactive engine (with real
    // rain outlook / calendar / goals) and user workflows also react!
    recordContextEvent(emitted);

    // Single narrator rule: when the cloud device socket is connected, let the
    // cloud Silence Gate arbitrate & deliver (with real weather & daily budget)
    // so the user never gets duplicate local + cloud notifications. Only fall
    // back to local delivery when offline.
    if (!isDeviceChannelConnected()) {
      const freshStore = useContextStore.getState();
      for (const event of emitted) {
        if (event.type === 'location.significant_move') continue;
        const decision = decideProactive({
          event,
          snapshot: freshStore.snapshot,
          settings: freshStore.settings,
          proactivity: freshStore.proactivity,
          quietHours: freshStore.quietHours,
          lastDelivered: freshStore.lastDelivered,
          onCall: freshStore.snapshot.device?.call?.inCall === true,
        });
        if (!decision.suppressed && decision.tier >= 2) {
          useContextStore.setState((s) => ({
            decisions: [decision, ...s.decisions].slice(0, 50),
            lastDelivered: { ...s.lastDelivered, [event.type]: Date.now() },
          }));
          const label =
            event.type === 'geofence.exit'
              ? '离家感知'
              : event.type === 'geofence.enter'
                ? '到点感知'
                : '位置感知';
          void deliverProactiveMessage({ decision, source: label, eventType: event.type });
        }
      }
    }
  }

  return {
    matchedFence: closestInside?.fence ?? null,
    emittedEvents: emitted,
    isMoving,
  };
}
