export type ActivityType = 'stationary' | 'walking' | 'running' | 'cycling' | 'automotive' | 'unknown';

export type PlaceSemanticTag = 'home' | 'office' | 'gym' | 'supermarket' | 'transit' | 'custom' | 'unknown';

export interface LiveContextSnapshot {
  updatedAt: string;
  observedAt?: Partial<Record<'motion' | 'health' | 'location' | 'calendarHint', string>>;
  timezone: string;
  location?: {
    precision: 'off' | 'city' | 'exact';
    city?: string;
    district?: string;
    lat?: number;
    lng?: number;
    accuracyM?: number;
    provider?: string;
    address?: string;
    placeTag: PlaceSemanticTag;
    placeName?: string;
    isMoving: boolean;
    fixedAt?: string;
  };
  motion?: {
    currentActivity: ActivityType;
    activityConfidence: 'low' | 'medium' | 'high';
    activityStartedAt?: string;
    todaySteps: number;
    activeCaloriesKcal?: number;
    sedentaryMinutes?: number;
  };
  health?: {
    lastNightSleepHours?: number;
    restingHeartRate?: number;
    hrvMs?: number;
    stepsToday?: number;
    readinessLevel?: 'low' | 'normal' | 'high';
  };
  parkingPin?: {
    lat: number;
    lng: number;
    savedAt: string;
    note?: string;
    photoUri?: string;
  };
  device: {
    /**
     * Absent until a real battery read happens. It must stay optional: a
     * placeholder here was pushed to the cloud as if measured and the agent
     * confidently reported the wrong number.
     */
    batteryLevel?: number;
    isCharging: boolean;
    lowPowerMode: boolean;
    networkType: 'wifi' | 'cellular' | 'offline';
    appState: 'active' | 'background' | 'inactive';
    audioOutput: 'speaker' | 'headphones' | 'bluetooth' | 'car_bluetooth' | 'carplay' | 'unknown';
    /** Live telephony state; absent where the platform does not expose it. */
    call?: {
      inCall: boolean;
      ringing: boolean;
    };
  };
  calendarHint?: {
    isInMeetingNow: boolean;
    nextEventTitle?: string;
    nextEventStartAt?: string;
  };
  /** Truthful device capability flags so the cloud brain knows what the phone can do. */
  permissions?: {
    postNotifications: boolean;
    location: 'always' | 'foreground' | 'denied';
    calendar: boolean;
    batteryExempt: boolean;
    motion: boolean;
    health?: 'granted' | 'partial' | 'denied' | 'unavailable';
    notificationListener: boolean;
    usage: boolean;
    contacts: boolean;
    microphone: boolean;
    camera: boolean;
    accessibility: boolean;
    sms: boolean;
    call: boolean;
    callLog: boolean;
    phoneState: boolean;
    photos: 'granted' | 'limited' | 'denied';
  };
  /**
   * Privacy-shielded atomic signals extracted on-device (PII-redacted, ZERO OTPs).
   * Gives the cloud Proactive Brain full visibility across parcels, bills,
   * high-importance notices, missed calls, app usage, and shared screenshots.
   */
  localSignals?: {
    recentNotices?: Array<{
      category: 'parcel' | 'bill' | 'flight' | 'chat' | 'other';
      importance: 'high' | 'normal' | 'low';
      title?: string;
      summary: string;
      code?: string;
      amount?: string;
      merchant?: string;
      flight?: string;
      app?: string;
      postedAt: string;
    }>;
    missedCalls?: Array<{
      peer: string;
      known: boolean;
      at?: string;
      count?: number;
    }>;
    topApps?: Array<{ app: string; minutes: number }>;
    recentShares?: Array<{ kind: string; label: string; summary: string; at: string }>;
    /**
     * Fused local user state (v2 spec 3.2). Raw usage/health traces stay on the
     * phone; the cloud only sees this enum plus a short reason.
     */
    userState?: {
      state: 'deep_focus' | 'commuting' | 'mild_fatigue' | 'late_night_scrolling' | 'social_busy' | 'idle';
      reason: string;
      interruptible: boolean;
      updatedAt: string;
    };
    updatedAt?: string;
  };
}

export type ContextEventType =
  | 'geofence.enter'
  | 'geofence.exit'
  | 'location.significant_move'
  | 'location.city_changed'
  | 'activity.started'
  | 'activity.ended'
  | 'parking.detected'
  | 'health.sleep_synced'
  | 'health.sedentary_alert'
  | 'device.battery_low'
  | 'device.charging_started'
  | 'device.network_restored'
  | 'device.audio_route_changed'
  | 'input.screenshot_shared'
  | 'input.clipboard_detected'
  | 'notice.extracted'
  | 'notice.rollup'
  | 'nfc.tag_scanned'
  | 'heartbeat.periodic';

export interface ContextEventEnvelope {
  eventId: string;
  type: ContextEventType;
  occurredAt: string;
  payload: Record<string, unknown>;
  snapshotDelta: Partial<LiveContextSnapshot>;
}

// Device tool protocol lives in one place; re-exported here for the existing
// imports that reach for it via the context types module.
export type { DeviceToolCallRequest, DeviceToolName } from './deviceTools';

export type ProactivityLevel = 'off' | 'urgent_only' | 'balanced' | 'proactive';

export type DeliveryTier = 0 | 1 | 2 | 3;

export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface SensingSettings {
  locationPrecision: 'off' | 'city' | 'exact';
  motion: boolean;
  health?: boolean;
  device: boolean;
  calendar: boolean;
  clipboard: boolean;
  nfc: boolean;
  shareIntent: boolean;
  hiddenMode: boolean;
}

export interface ProactiveDecision {
  eventId: string;
  tier: DeliveryTier;
  suppressed: boolean;
  reason?: string;
  title?: string;
  body?: string;
}

export interface ContextSyncState {
  online: boolean;
  pending: number;
  lastSyncedAt?: string;
}
