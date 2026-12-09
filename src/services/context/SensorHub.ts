import * as Battery from 'expo-battery';
import * as Calendar from 'expo-calendar';
import * as Clipboard from 'expo-clipboard';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import { Platform } from 'react-native';

import { mergeSnapshot } from '@/src/services/context/ContextEngine';
import { pushContextSnapshot } from '@/src/services/context/ContextSync';
import { getCallState } from '@/src/services/device/nativeAgent';
import { getBestAvailablePosition, syncHealthSnapshot } from '@/src/services/device/liveSensors';
import { syncMotionSnapshot } from '@/src/services/context/MotionTracker';
import { resolveLocation } from '@/src/services/context/amapClient';
import { useContextStore } from '@/src/store/useContextStore';
import type { LiveContextSnapshot } from '@/src/types/context';

export type SensorSyncResult = {
  ok: boolean;
  patch: Partial<LiveContextSnapshot>;
  message: string;
};

export async function syncDeviceSnapshot(): Promise<SensorSyncResult> {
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
      // `-1` means the platform could not read a level; keep whatever we had
      // rather than storing a negative percentage.
      ...(typeof level === 'number' && level >= 0 ? { batteryLevel: level } : {}),
      isCharging: batteryResult.value.batteryState === Battery.BatteryState.CHARGING,
      lowPowerMode: batteryResult.value.lowPowerMode ?? false,
    };
  }

  if (networkResult.status === 'fulfilled') {
    const type = networkResult.value.type;
    patch.device = {
      ...(patch.device ?? state.snapshot.device),
      networkType: type === Network.NetworkStateType.WIFI ? 'wifi' : type === Network.NetworkStateType.CELLULAR ? 'cellular' : 'offline',
    };
  }

  // Call state comes from the native telephony bridge. It feeds the proactive
  // silence gate: a ringing or active call is the one context where Muse must
  // stay quiet.
  if (Platform.OS === 'android') {
    const call = await getCallState();
    patch.device = {
      ...(patch.device ?? state.snapshot.device),
      call: { inCall: call.inCall, ringing: call.ringing },
    };
  }

  if (state.settings.locationPrecision !== 'off') {
    try {
      // Read-only check: cold start must not raise a permission dialog. The
      // onboarding/sensing switches are the only places that request a grant.
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.granted) {
        // Bounded read with a last-known fallback: a cold GPS start indoors
        // used to stall this path until the platform gave up, so the snapshot
        // never got a city for the rest of the session.
        const position = await getBestAvailablePosition();
        if (position) {
          // The coordinate is ALWAYS sent for resolution, even when the user
          // chose "city only": reverse geocoding is how the city is obtained in
          // the first place, so withholding it made nearby search impossible.
          // What the user restricts is *persistence*, not the lookup — the
          // shape stored below decides that.
          const resolved = await resolveLocation({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });

          const precision = state.settings.locationPrecision;
          patch.location = {
            precision,
            // Only `exact` keeps the raw coordinate in the snapshot. `city`
            // keeps the resolved city/district and drops lat/lng entirely.
            lat: precision === 'exact' ? position.coords.latitude : undefined,
            lng: precision === 'exact' ? position.coords.longitude : undefined,
            placeTag: resolved?.placeTag ?? 'unknown',
            placeName: resolved?.poiName ?? resolved?.address,
            city: resolved?.city,
            district: resolved?.district,
            isMoving: false,
          };
        }
      }
    } catch {
      // Permission can be denied; keep the rest of the snapshot.
    }
  } else {
    // Turning location off must also drop what was already stored, otherwise the
    // next snapshot push would keep uploading the last known coordinate.
    patch.location = {
      precision: 'off',
      placeTag: 'unknown',
      isMoving: false,
      lat: undefined,
      lng: undefined,
      city: undefined,
      district: undefined,
      placeName: undefined,
    };
  }

  if (state.settings.calendar) {
    try {
      // Same rule as location: never request from a background sync.
      const permission = await Calendar.getCalendarPermissionsAsync();
      if (permission.granted) {
        const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
        const now = new Date();
        const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        const events = (
          await Promise.all(calendars.map((calendar) => Calendar.getEventsAsync([calendar.id], now, end)))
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

  // Steps and activity are their own subsystem: they need a rolling ledger and
  // a platform split (see MotionTracker), so they report a patch rather than
  // being queried inline here.
  try {
    const motion = await syncMotionSnapshot();
    if (motion.ok) Object.assign(patch, motion.patch);
  } catch (error) {
    console.warn('[sensorHub] motion sync failed', error);
  }

  // Health comes from Health Connect and only when the user enabled it; the
  // snapshot's health block used to be written exclusively by the Dev Simulator.
  if (state.settings.health) {
    try {
      const health = await syncHealthSnapshot();
      if (health.updated) {
        patch.health = {
          ...(patch.health ?? state.snapshot.health),
          ...(health.sleepHours !== undefined ? { lastNightSleepHours: health.sleepHours } : {}),
          ...(health.restingHeartRate !== undefined
            ? { restingHeartRate: health.restingHeartRate }
            : {}),
        };
      }
    } catch (error) {
      console.warn('[sensorHub] health sync failed', error);
    }
  }

  const snapshot = mergeSnapshot(state.snapshot, patch);
  useContextStore.setState({
    snapshot,
    sync: { online: true, pending: state.events.length, lastSyncedAt: new Date().toISOString() },
  });

  // The cloud copy is what the agent reads when it calls resolve_location. A
  // sensor sync used to stop at the local store, so the backend kept the last
  // snapshot it had (often a city-only fix from before the user chose exact).
  void pushContextSnapshot();

  return {
    ok: true,
    patch,
    message: `电量 ${
      snapshot.device.batteryLevel === undefined
        ? '未知'
        : `${Math.round(snapshot.device.batteryLevel * 100)}%`
    } · ${snapshot.device.networkType} · 运动 ${snapshot.motion?.currentActivity ?? 'unknown'} · ${snapshot.motion?.todaySteps ?? 0} 步`,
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
