import * as Battery from 'expo-battery';
import * as Calendar from 'expo-calendar';
import * as Clipboard from 'expo-clipboard';
import * as Network from 'expo-network';
import { Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

import type { L0Extraction } from '@/src/ai/local/l0Extractors';
import { maskPeerIdentifier, redactPII } from '@/src/ai/local/piiRedaction';
import { listLocalNotifications } from '@/src/db/localNotifications';
import { mergeSnapshot } from '@/src/services/context/ContextEngine';
import { pushContextSnapshot } from '@/src/services/context/ContextSync';
import { resolveLocation } from '@/src/services/context/amapClient';
import { distanceMeters } from '@/src/services/context/geo';
import { evaluateLocationTransition, matchSavedGeofence } from '@/src/services/context/locationTransitions';
import { syncMotionSnapshot } from '@/src/services/context/MotionTracker';
import {
  getBestAvailablePosition,
  hasForegroundLocationGrant,
} from '@/src/services/device/liveSensors';
import {
  getCallState,
  getUsageSummary,
  hasUsageAccess,
  readCallLog,
  reverseGeocodeNative,
} from '@/src/services/device/nativeAgent';
import { useContextStore } from '@/src/store/useContextStore';
import type { LiveContextSnapshot, PlaceSemanticTag } from '@/src/types/context';

export type SensorSyncResult = {
  ok: boolean;
  patch: Partial<LiveContextSnapshot>;
  message: string;
};

type RecentShareEntry = { kind: string; label: string; summary: string; at: string };

const RECENT_SHARES_KEY = 'recent_shares_v1';
const LOCAL_SIGNAL_WINDOW_MS = 24 * 60 * 60 * 1000;
let localSignalsKv: ReturnType<typeof createMMKV> | null | undefined;
let memoryRecentShares: RecentShareEntry[] = [];

function getLocalSignalsKv(): ReturnType<typeof createMMKV> | null {
  if (localSignalsKv !== undefined) return localSignalsKv;
  try {
    localSignalsKv = createMMKV({ id: 'muse-local-signals' });
  } catch {
    localSignalsKv = null;
  }
  return localSignalsKv;
}

function readRecentShareSummaries(): RecentShareEntry[] {
  const cutoff = Date.now() - LOCAL_SIGNAL_WINDOW_MS;
  let items: RecentShareEntry[] = memoryRecentShares;
  const kv = getLocalSignalsKv();
  if (kv) {
    try {
      const raw = kv.getString(RECENT_SHARES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RecentShareEntry[];
        if (Array.isArray(parsed)) items = parsed;
      }
    } catch {
      // Keep memory fallback.
    }
  }
  return items.filter((item) => {
    const ts = Date.parse(item.at);
    return Number.isFinite(ts) && ts >= cutoff;
  });
}

/**
 * Records a PII-redacted summary of an item shared into Muse (screenshot OCR,
 * product link, receipt, flight pass) into a 24h local ring buffer so the
 * Proactive Brain can cross-reference recent user captures with location & time.
 */
export function recordLocalShareSummary(entry: {
  kind: string;
  label: string;
  summary: string;
  at?: string;
}): void {
  const clean: RecentShareEntry = {
    kind: entry.kind,
    label: redactPII(entry.label).slice(0, 60),
    summary: redactPII(entry.summary).slice(0, 140),
    at: entry.at ?? new Date().toISOString(),
  };
  const next = [clean, ...readRecentShareSummaries()].slice(0, 6);
  memoryRecentShares = next;
  const kv = getLocalSignalsKv();
  if (kv) {
    try {
      kv.set(RECENT_SHARES_KEY, JSON.stringify(next));
    } catch {
      // Best-effort persistence.
    }
  }
}

/**
 * Collects privacy-shielded atomic signals from on-device sources:
 *   - Non-OTP, non-promo local notifications (parcels, bills, flights, high-importance)
 *   - Missed calls (peer names/numbers masked via local PII shield)
 *   - Top 5 foreground apps today
 *   - Recent PII-redacted shared screenshots / links
 */
async function collectLocalAtomicSignals(): Promise<LiveContextSnapshot['localSignals'] | undefined> {
  const cutoff = Date.now() - LOCAL_SIGNAL_WINDOW_MS;

  const [noticesRes, callsRes, usageRes] = await Promise.allSettled([
    listLocalNotifications(25),
    Platform.OS === 'android'
      ? readCallLog(6, true)
      : Promise.resolve({ ok: false, items: [] as Array<{ number: string; name: string | null; at: string }> }),
    Platform.OS === 'android'
      ? hasUsageAccess().then((ok) => (ok ? getUsageSummary('today') : []))
      : Promise.resolve([] as Array<{ packageName: string; label: string; minutes: number }>),
  ]);

  const recentNotices: NonNullable<LiveContextSnapshot['localSignals']>['recentNotices'] = [];
  if (noticesRes.status === 'fulfilled') {
    for (const row of noticesRes.value) {
      if (row.category === 'otp' || row.category === 'promo') continue;
      const postedMs = Date.parse(row.postedAt);
      if (Number.isFinite(postedMs) && postedMs < cutoff) continue;
      const payload = (row.payload ?? {}) as Partial<L0Extraction>;
      const category =
        row.category === 'parcel' ||
        row.category === 'bill' ||
        row.category === 'flight' ||
        row.category === 'chat'
          ? row.category
          : 'other';
      recentNotices.push({
        category,
        importance: row.importance,
        title: row.title ? redactPII(row.title).slice(0, 60) : undefined,
        summary: redactPII(row.text).slice(0, 120),
        code: payload.code,
        amount: payload.amount,
        merchant: payload.merchant ? redactPII(payload.merchant).slice(0, 40) : undefined,
        flight: payload.flight,
        app: row.app,
        postedAt: row.postedAt,
      });
      if (recentNotices.length >= 10) break;
    }
  }

  const missedCalls: NonNullable<LiveContextSnapshot['localSignals']>['missedCalls'] = [];
  if (callsRes.status === 'fulfilled' && callsRes.value.ok) {
    const grouped = new Map<string, { peer: string; known: boolean; at?: string; count: number }>();
    for (const item of callsRes.value.items) {
      const ts = Date.parse(item.at);
      if (Number.isFinite(ts) && ts < cutoff) continue;
      const rawPeer = (item.name && item.name.trim()) || item.number;
      if (!rawPeer) continue;
      const masked = maskPeerIdentifier(rawPeer);
      const existing = grouped.get(masked);
      if (existing) {
        existing.count += 1;
      } else {
        grouped.set(masked, {
          peer: masked,
          known: Boolean(item.name && item.name.trim()),
          at: item.at,
          count: 1,
        });
      }
    }
    missedCalls.push(...Array.from(grouped.values()).slice(0, 5));
  }

  const topApps: NonNullable<LiveContextSnapshot['localSignals']>['topApps'] = [];
  if (usageRes.status === 'fulfilled' && Array.isArray(usageRes.value)) {
    const sorted = [...usageRes.value]
      .filter((item) => item.minutes >= 2)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 5);
    for (const item of sorted) {
      topApps.push({
        app: item.label || item.packageName,
        minutes: Math.round(item.minutes),
      });
    }
  }

  const recentShares = readRecentShareSummaries().slice(0, 5);

  return {
    recentNotices: recentNotices.length > 0 ? recentNotices : undefined,
    missedCalls: missedCalls.length > 0 ? missedCalls : undefined,
    topApps: topApps.length > 0 ? topApps : undefined,
    recentShares: recentShares.length > 0 ? recentShares : undefined,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Syncs live hardware sensors, GMS-free native location, address resolution,
 * local geofence transitions, health, calendar, and device permission summary.
 */
export async function syncDeviceSnapshot(
  options: {
    forceFreshLocation?: boolean;
    /** Pre-acquired coordinate (e.g. from native LocationManager watch callback). */
    overrideFix?: { lat: number; lng: number; accuracyM?: number; provider?: string };
  } = {},
): Promise<SensorSyncResult> {
  if (Platform.OS === 'web') {
    return { ok: false, patch: {}, message: 'Web 预览无法读取原生传感器' };
  }

  const state = useContextStore.getState();
  const patch: Partial<LiveContextSnapshot> = {};

  const [batteryResult, networkResult] = await Promise.allSettled([
    Battery.getPowerStateAsync(),
    Network.getNetworkStateAsync(),
  ]);

  if (batteryResult.status === 'fulfilled') {
    const level = batteryResult.value.batteryLevel;
    patch.device = {
      ...state.snapshot.device,
      ...(typeof level === 'number' && level >= 0 ? { batteryLevel: level } : {}),
      isCharging: batteryResult.value.batteryState === Battery.BatteryState.CHARGING,
      lowPowerMode: batteryResult.value.lowPowerMode ?? false,
    };
  }

  if (networkResult.status === 'fulfilled') {
    const type = networkResult.value.type;
    patch.device = {
      ...(patch.device ?? state.snapshot.device),
      networkType:
        type === Network.NetworkStateType.WIFI
          ? 'wifi'
          : type === Network.NetworkStateType.CELLULAR
            ? 'cellular'
            : 'offline',
    };
  }

  if (Platform.OS === 'android') {
    const call = await getCallState();
    patch.device = {
      ...(patch.device ?? state.snapshot.device),
      call: { inCall: call.inCall, ringing: call.ringing },
    };
  }

  // --- Location acquisition + reverse geocode + proactive transitions -------
  if (state.settings.locationPrecision !== 'off' && !state.settings.hiddenMode) {
    try {
      const granted = await hasForegroundLocationGrant();
      if (granted) {
        let fix = options.overrideFix ?? null;
        if (!fix) {
          const position = await getBestAvailablePosition({
            forceFresh: options.forceFreshLocation,
          });
          if (position) {
            fix = {
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              accuracyM: position.coords.accuracy ?? undefined,
              provider: position.provider,
            };
          }
        }

        if (fix) {
          const prevLoc = state.snapshot.location;
          const movedFromPrev =
            prevLoc?.lat !== undefined && prevLoc?.lng !== undefined
              ? distanceMeters({ lat: prevLoc.lat, lng: prevLoc.lng }, { lat: fix.lat, lng: fix.lng })
              : Number.POSITIVE_INFINITY;

          // Match user's own saved geofence locally first (instant, works offline!)
          const localFence = matchSavedGeofence(fix.lat, fix.lng);

          // Avoid burning Amap quota when stationary within 80m and city already known.
          let resolved: {
            city?: string;
            district?: string;
            address?: string;
            poiName?: string;
            placeTag?: PlaceSemanticTag;
          } | null = null;

          const needsGeocode =
            options.forceFreshLocation ||
            !prevLoc?.city ||
            !prevLoc?.placeName ||
            movedFromPrev >= 80;

          if (needsGeocode) {
            const amap = await resolveLocation({ lat: fix.lat, lng: fix.lng }).catch(() => null);
            if (amap?.found) {
              resolved = {
                city: amap.city,
                district: amap.district,
                address: amap.address,
                poiName: amap.poiName,
                placeTag: amap.placeTag,
              };
            } else if (Platform.OS === 'android') {
              const nativeGeo = await reverseGeocodeNative(fix.lat, fix.lng).catch(() => null);
              if (nativeGeo?.found) {
                resolved = {
                  city: nativeGeo.city,
                  district: nativeGeo.district,
                  address: nativeGeo.address,
                  poiName: nativeGeo.poiName,
                };
              }
            }
          }

          // Preserve previous resolved address if we barely moved and geocoder had a hiccup.
          const preservePrev = !resolved && movedFromPrev < 250;
          const city = resolved?.city ?? (preservePrev ? prevLoc?.city : undefined);
          const district = resolved?.district ?? (preservePrev ? prevLoc?.district : undefined);
          const address = resolved?.address ?? (preservePrev ? prevLoc?.address : undefined);
          const placeName =
            localFence?.fence.label ??
            resolved?.poiName ??
            resolved?.address ??
            (preservePrev ? prevLoc?.placeName : undefined);
          const placeTag =
            localFence?.fence.tag ??
            resolved?.placeTag ??
            (preservePrev ? prevLoc?.placeTag : undefined) ??
            'unknown';

          const transition = await evaluateLocationTransition({
            lat: fix.lat,
            lng: fix.lng,
            accuracyM: fix.accuracyM,
            city,
            district,
            placeTag,
            placeName,
          });

          const precision = state.settings.locationPrecision;
          patch.location = {
            precision,
            lat: precision === 'exact' ? fix.lat : undefined,
            lng: precision === 'exact' ? fix.lng : undefined,
            accuracyM: fix.accuracyM ? Math.round(fix.accuracyM) : undefined,
            provider: fix.provider,
            address,
            placeTag: transition.matchedFence?.tag ?? placeTag,
            placeName: transition.matchedFence?.label ?? placeName,
            city,
            district,
            isMoving: transition.isMoving,
            fixedAt: new Date().toISOString(),
          };
        }
      }
    } catch (error) {
      console.warn('[sensorHub] location sync failed', error);
    }
  } else {
    patch.location = {
      precision: 'off',
      placeTag: 'unknown',
      isMoving: false,
      lat: undefined,
      lng: undefined,
      accuracyM: undefined,
      provider: undefined,
      address: undefined,
      city: undefined,
      district: undefined,
      placeName: undefined,
      fixedAt: undefined,
    };
  }

  // --- Calendar -------------------------------------------------------------
  if (state.settings.calendar && !state.settings.hiddenMode) {
    try {
      const permission = await Calendar.getCalendarPermissions();
      if (permission.granted) {
        const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
        const now = new Date();
        const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        const events = (
          await Promise.all(calendars.map((calendar) => calendar.listEvents(now, end)))
        ).flat();
        const next = events
          .filter((event) => new Date(event.startDate) >= now)
          .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())[0];
        patch.calendarHint = {
          isInMeetingNow: events.some(
            (event) => new Date(event.startDate) <= now && new Date(event.endDate) >= now,
          ),
          nextEventTitle: next?.title,
          nextEventStartAt: next ? new Date(next.startDate).toISOString() : undefined,
        };
      }
    } catch {
      // Calendar permission denied.
    }
  }

  // --- Motion & Native Health -----------------------------------------------
  if (state.settings.motion && !state.settings.hiddenMode) {
    try {
      const motion = await syncMotionSnapshot();
      if (motion.ok) {
        if (motion.patch.motion) {
          patch.motion = motion.patch.motion;
          patch.health = {
            ...(patch.health ?? state.snapshot.health),
            stepsToday: motion.patch.motion.todaySteps,
          };
        }
        if (motion.patch.device?.audioOutput && patch.device) {
          patch.device = { ...patch.device, audioOutput: motion.patch.device.audioOutput };
        }
      }
    } catch (error) {
      console.warn('[sensorHub] motion sync failed', error);
    }
  }

  // --- Privacy-shielded on-device atomic signals ----------------------------
  if (!state.settings.hiddenMode) {
    try {
      const localSignals = await collectLocalAtomicSignals();
      if (localSignals) patch.localSignals = localSignals;

      // Local multi-sensor fusion (v2 spec 3.2): only the resulting state enum
      // and a short reason leave the phone, never the raw app/health traces.
      const { fuseUserState } = await import('@/src/ai/local/localIntelligenceHub');
      const fused = await fuseUserState({
        snapshot: mergeSnapshot(state.snapshot, patch),
        unreadNotifications5m: localSignals?.recentNotices?.length ?? 0,
      });
      patch.localSignals = {
        ...(patch.localSignals ?? {}),
        userState: {
          state: fused.state,
          reason: fused.reason,
          interruptible: fused.interruptible,
          updatedAt: new Date(fused.updatedAt).toISOString(),
        },
      };
    } catch {
      // Non-fatal.
    }
  }

  // --- Truthful permission capability summary for the cloud brain -----------
  try {
    // Lazy require avoids a circular import between orchestrator -> SensorHub -> orchestrator.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { collectDevicePermissionSummary } = require('@/src/services/permissions/orchestrator') as {
      collectDevicePermissionSummary: () => Promise<LiveContextSnapshot['permissions']>;
    };
    patch.permissions = await collectDevicePermissionSummary();
  } catch {
    // Non-fatal.
  }

  const snapshot = mergeSnapshot(state.snapshot, patch);
  useContextStore.setState({
    snapshot,
    sync: { online: true, pending: state.events.length, lastSyncedAt: new Date().toISOString() },
  });

  void pushContextSnapshot();

  const locSummary = snapshot.location?.placeName
    ? `${snapshot.location.city ?? ''}${snapshot.location.placeName ? `·${snapshot.location.placeName}` : ''}`
    : snapshot.location?.city ?? (snapshot.location?.lat ? '已获取坐标' : '未定位');

  return {
    ok: true,
    patch,
    message: `位置 ${locSummary} · 电量 ${
      snapshot.device.batteryLevel === undefined
        ? '未知'
        : `${Math.round(snapshot.device.batteryLevel * 100)}%`
    } · ${snapshot.device.networkType} · ${snapshot.motion?.todaySteps ?? 0} 步`,
  };
}

export async function readClipboardSignal(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  const hasString = await Clipboard.hasStringAsync();
  if (!hasString) return null;
  const text = await Clipboard.getStringAsync();
  const match = text.match(/\b(CA\d{3,4}|SF\d{3,4}|[A-Z]{2}\d{6,10})\b/);
  return match?.[0] ?? null;
}
