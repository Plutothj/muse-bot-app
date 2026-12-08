export type ActivityType = 'stationary' | 'walking' | 'running' | 'cycling' | 'automotive' | 'unknown';

export type PlaceSemanticTag = 'home' | 'office' | 'gym' | 'supermarket' | 'transit' | 'custom' | 'unknown';

export interface LiveContextSnapshot {
  updatedAt: string;
  timezone: string;
  location?: {
    precision: 'off' | 'city' | 'exact';
    city?: string;
    district?: string;
    lat?: number;
    lng?: number;
    placeTag: PlaceSemanticTag;
    placeName?: string;
    isMoving: boolean;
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
    batteryLevel: number;
    isCharging: boolean;
    lowPowerMode: boolean;
    networkType: 'wifi' | 'cellular' | 'offline';
    appState: 'active' | 'background' | 'inactive';
    audioOutput: 'speaker' | 'headphones' | 'carplay' | 'unknown';
  };
  calendarHint?: {
    isInMeetingNow: boolean;
    nextEventTitle?: string;
    nextEventStartAt?: string;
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
  | 'nfc.tag_scanned'
  | 'heartbeat.periodic';

export interface ContextEventEnvelope {
  eventId: string;
  type: ContextEventType;
  occurredAt: string;
  payload: Record<string, unknown>;
  snapshotDelta: Partial<LiveContextSnapshot>;
}

export type DeviceToolName =
  | 'device.get_precise_location'
  | 'device.read_health_summary'
  | 'device.schedule_local_reminder'
  | 'device.open_deep_link'
  | 'device.speak_briefing'
  | 'device.update_live_activity'
  | 'device.save_parking_pin'
  | 'device.create_shopping_checklist';

export interface DeviceToolCallRequest {
  callId: string;
  tool: DeviceToolName;
  args: Record<string, unknown>;
  requiresUserConfirm: boolean;
  expiresAt: string;
}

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
  health: boolean;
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
