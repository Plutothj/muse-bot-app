import type { ContextEventEnvelope, LiveContextSnapshot, QuietHours } from '@/src/types/context';

/**
 * Seed snapshot used only until the first real sensor sync lands.
 *
 * Every field here must be *absent*, not a plausible-looking placeholder. The
 * seed previously carried `city: '北京'` and `batteryLevel: 0.68`, and because
 * the snapshot is what gets pushed to the cloud, the agent repeated that fake
 * city (long after the user left Beijing) and that fake 68% battery (while the
 * phone was at 90% and charging) as if it had measured them. `undefined` lets
 * the agent say "not known yet", which is the truth.
 */
export const defaultSnapshot: LiveContextSnapshot = {
  updatedAt: new Date().toISOString(),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai',
  location: { precision: 'city', placeTag: 'unknown', isMoving: false },
  motion: { currentActivity: 'unknown', activityConfidence: 'low', todaySteps: 0, sedentaryMinutes: 0 },
  health: { readinessLevel: 'normal' },
  device: {
    isCharging: false,
    lowPowerMode: false,
    networkType: 'offline',
    appState: 'active',
    audioOutput: 'unknown',
  },
  calendarHint: { isInMeetingNow: false },
};

export function mergeSnapshot(
  current: LiveContextSnapshot,
  delta: Partial<LiveContextSnapshot>,
): LiveContextSnapshot {
  return {
    ...current,
    ...delta,
    updatedAt: new Date().toISOString(),
    observedAt: {
      ...current.observedAt,
      ...Object.fromEntries(
        (['motion', 'health', 'location', 'calendarHint'] as const)
          .filter((domain) => delta[domain] !== undefined)
          .map((domain) => [domain, new Date().toISOString()]),
      ),
    },
    location: delta.location ? { ...current.location, ...delta.location } : current.location,
    motion: delta.motion ? { ...current.motion, ...delta.motion } : current.motion,
    health: delta.health ? { ...current.health, ...delta.health } : current.health,
    device: { ...current.device, ...delta.device },
    calendarHint: delta.calendarHint
      ? { ...current.calendarHint, ...delta.calendarHint }
      : current.calendarHint,
    permissions: delta.permissions
      ? { ...current.permissions, ...delta.permissions }
      : current.permissions,
    localSignals: delta.localSignals
      ? { ...current.localSignals, ...delta.localSignals }
      : current.localSignals,
  };
}

export function isQuietHours(quietHours: QuietHours, date = new Date()): boolean {
  if (!quietHours.enabled) return false;
  const [startH, startM] = quietHours.start.split(':').map(Number);
  const [endH, endM] = quietHours.end.split(':').map(Number);
  const minutes = date.getHours() * 60 + date.getMinutes();
  const start = startH * 60 + startM;
  const end = endH * 60 + endM;
  if (start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function envelope(
  type: ContextEventEnvelope['type'],
  payload: Record<string, unknown>,
  snapshotDelta: Partial<LiveContextSnapshot> = {},
): ContextEventEnvelope {
  return {
    eventId: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    occurredAt: new Date().toISOString(),
    payload,
    snapshotDelta,
  };
}
