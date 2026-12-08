import type { ContextEventEnvelope, LiveContextSnapshot, QuietHours } from '@/src/types/context';

export const defaultSnapshot: LiveContextSnapshot = {
  updatedAt: new Date().toISOString(),
  timezone: 'Asia/Shanghai',
  location: { precision: 'city', city: '北京', placeTag: 'unknown', isMoving: false },
  motion: { currentActivity: 'stationary', activityConfidence: 'medium', todaySteps: 0, sedentaryMinutes: 0 },
  health: { readinessLevel: 'normal' },
  device: {
    batteryLevel: 0.68,
    isCharging: false,
    lowPowerMode: false,
    networkType: 'wifi',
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
    location: delta.location ? { ...current.location, ...delta.location } : current.location,
    motion: delta.motion ? { ...current.motion, ...delta.motion } : current.motion,
    health: delta.health ? { ...current.health, ...delta.health } : current.health,
    device: { ...current.device, ...delta.device },
    calendarHint: delta.calendarHint
      ? { ...current.calendarHint, ...delta.calendarHint }
      : current.calendarHint,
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
