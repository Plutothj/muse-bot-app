import type { ContextEventEnvelope, ContextEventType, LiveContextSnapshot } from '@/src/types/context';

export type Scenario = {
  id: string;
  label: string;
  group: '出行与天气' | '本地生活' | '隐形入口' | '健康与精力' | '无屏与外设' | '财务与社交';
  eventType: ContextEventType;
  payload: Record<string, unknown>;
  snapshotDelta: Partial<LiveContextSnapshot>;
};

const now = () => new Date().toISOString();

export const scenarios: Scenario[] = [
  {
    id: 'leave_home_rain',
    label: '模拟离家（降雨）',
    group: '出行与天气',
    eventType: 'geofence.exit',
    payload: { fence: 'home', rainProbability: 0.72 },
    snapshotDelta: { location: { precision: 'exact', placeTag: 'home', isMoving: true, city: '北京' } },
  },
  {
    id: 'arrive_home_parcel',
    label: '模拟到家（有快递）',
    group: '本地生活',
    eventType: 'geofence.enter',
    payload: { fence: 'home', parcels: 2, pickupCode: '4-2-108' },
    snapshotDelta: { location: { precision: 'exact', placeTag: 'home', isMoving: false, city: '北京' } },
  },
  {
    id: 'enter_supermarket',
    label: '模拟进入超市围栏',
    group: '本地生活',
    eventType: 'geofence.enter',
    payload: { fence: 'supermarket', items: ['咖啡豆', '垃圾袋'] },
    snapshotDelta: { location: { precision: 'exact', placeTag: 'supermarket', isMoving: false, placeName: '山姆会员店' } },
  },
  {
    id: 'city_changed',
    label: '模拟跨城落地上海',
    group: '出行与天气',
    eventType: 'location.city_changed',
    payload: { from: '北京', to: '上海' },
    snapshotDelta: { location: { precision: 'city', placeTag: 'transit', isMoving: true, city: '上海' } },
  },
  {
    id: 'run_start',
    label: '模拟开始跑步',
    group: '健康与精力',
    eventType: 'activity.started',
    payload: { activity: 'running' },
    snapshotDelta: { motion: { currentActivity: 'running', activityConfidence: 'high', todaySteps: 3200 } },
  },
  {
    id: 'run_end',
    label: '模拟结束跑步',
    group: '健康与精力',
    eventType: 'activity.ended',
    payload: { activity: 'running', durationMinutes: 28, steps: 5400 },
    snapshotDelta: { motion: { currentActivity: 'walking', activityConfidence: 'high', todaySteps: 8600 } },
  },
  {
    id: 'parking_detected',
    label: '模拟驾车转步行（记停车位）',
    group: '出行与天气',
    eventType: 'parking.detected',
    payload: { lat: 31.2304, lng: 121.4737, note: 'B2 层 C 区 042' },
    snapshotDelta: { motion: { currentActivity: 'walking', activityConfidence: 'medium', todaySteps: 1200 } },
  },
  {
    id: 'sleep_short',
    label: '模拟昨晚仅睡 5 小时',
    group: '健康与精力',
    eventType: 'health.sleep_synced',
    payload: { sleepHours: 5.0, hrvMs: 38 },
    snapshotDelta: { health: { lastNightSleepHours: 5, hrvMs: 38, readinessLevel: 'low' } },
  },
  {
    id: 'battery_low',
    label: '模拟电量降至 12%',
    group: '无屏与外设',
    eventType: 'device.battery_low',
    payload: { batteryLevel: 0.12 },
    snapshotDelta: { device: { batteryLevel: 0.12, isCharging: false, lowPowerMode: true, networkType: 'cellular', appState: 'active', audioOutput: 'unknown' } },
  },
  {
    id: 'screenshot_shared',
    label: '模拟截屏分享餐厅',
    group: '隐形入口',
    eventType: 'input.screenshot_shared',
    payload: { kind: 'restaurant', text: '新荣记 预订 周六 19:30' },
    snapshotDelta: {},
  },
  {
    id: 'clipboard_flight',
    label: '模拟识别航班号',
    group: '隐形入口',
    eventType: 'input.clipboard_detected',
    payload: { match: 'CA1832', kind: 'flight' },
    snapshotDelta: {},
  },
  {
    id: 'nfc_bedside',
    label: '模拟床头 NFC 晚安流程',
    group: '无屏与外设',
    eventType: 'nfc.tag_scanned',
    payload: { tag: 'bedside_night_routine' },
    snapshotDelta: { device: { batteryLevel: 0.62, isCharging: true, lowPowerMode: false, networkType: 'wifi', appState: 'background', audioOutput: 'unknown' } },
  },
  {
    id: 'sedentary',
    label: '模拟久坐 95 分钟',
    group: '健康与精力',
    eventType: 'health.sedentary_alert',
    payload: { minutes: 95 },
    snapshotDelta: { motion: { currentActivity: 'stationary', activityConfidence: 'high', todaySteps: 2100, sedentaryMinutes: 95 } },
  },
];

export function toEnvelope(scenario: Scenario): ContextEventEnvelope {
  return {
    eventId: `${scenario.id}-${Date.now()}`,
    type: scenario.eventType,
    occurredAt: now(),
    payload: scenario.payload,
    snapshotDelta: scenario.snapshotDelta,
  };
}
