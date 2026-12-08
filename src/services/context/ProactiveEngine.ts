import type {
  ContextEventEnvelope,
  LiveContextSnapshot,
  ProactiveDecision,
  ProactivityLevel,
  QuietHours,
  SensingSettings,
} from '@/src/types/context';
import { isQuietHours } from './ContextEngine';

const COOLDOWN_MINUTES: Partial<Record<ContextEventEnvelope['type'], number>> = {
  'activity.ended': 120,
  'health.sedentary_alert': 120,
  'device.battery_low': 360,
  'geofence.enter': 30,
  'geofence.exit': 30,
  'input.clipboard_detected': 5,
  'input.screenshot_shared': 5,
  'heartbeat.periodic': 30,
};

const URGENT_TYPES: ContextEventEnvelope['type'][] = [
  'location.city_changed',
  'device.battery_low',
  'geofence.enter',
  'parking.detected',
];

function describe(event: ContextEventEnvelope): { title: string; body: string } {
  switch (event.type) {
    case 'geofence.exit':
      return { title: '出门提醒', body: '刚出门，预计 1 小时后有中雨，记得带伞。' };
    case 'geofence.enter':
      return {
        title: '顺路提醒',
        body: event.payload.parcels
          ? `快到家了，驿站有 ${event.payload.parcels} 个快递待取（取件码 ${event.payload.pickupCode ?? '—'}）。`
          : '你到常去的地点了，需要我列一份顺路清单吗？',
      };
    case 'location.city_changed':
      return {
        title: '跨城提醒',
        body: `刚到${event.payload.to ?? '新城市'}。要我把酒店、车程和附近联系人都整理出来吗？`,
      };
    case 'parking.detected':
      return { title: '停车位已记录', body: `已记住停车点${event.payload.note ? `：${event.payload.note}` : ''}。` };
    case 'activity.ended':
      return { title: '运动完成', body: `本次${event.payload.activity ?? '运动'} ${event.payload.durationMinutes ?? 0} 分钟，已更新目标进度。` };
    case 'health.sleep_synced':
      return { title: '睡眠提醒', body: `昨晚只睡了 ${event.payload.sleepHours ?? '—'} 小时，今天建议降低训练强度。` };
    case 'health.sedentary_alert':
      return { title: '久坐提醒', body: `已连续静止 ${event.payload.minutes ?? 0} 分钟，起来喝口水吧。` };
    case 'device.battery_low':
      return { title: '电量预警', body: '电量低于 18%，附近没有充电器，建议现在充电。' };
    case 'input.screenshot_shared':
      return { title: '截屏已识别', body: '识别到餐厅/收据内容，要加入清单或写入日历吗？' };
    case 'input.clipboard_detected':
      return { title: '识别到单号', body: `剪贴板里是 ${event.payload.match ?? '一个单号'}，要开始盯动态吗？` };
    case 'nfc.tag_scanned':
      return { title: '晚安流程', body: '已切换晚安模式：核对闹钟、生成明日简报。' };
    default:
      return { title: 'Muse', body: '有一条新的上下文变化。' };
  }
}

export function decideProactive(input: {
  event: ContextEventEnvelope;
  snapshot: LiveContextSnapshot;
  settings: SensingSettings;
  proactivity: ProactivityLevel;
  quietHours: QuietHours;
  lastDelivered: Record<string, number>;
  /** Live call state from the phone; absent on iOS/web. */
  onCall?: boolean;
}): ProactiveDecision {
  const { event, snapshot, settings, proactivity, quietHours, lastDelivered, onCall } = input;
  const base: ProactiveDecision = { eventId: event.eventId, tier: 0, suppressed: true };

  if (settings.hiddenMode) return { ...base, reason: '隐身模式已开启' };
  if (proactivity === 'off' && !URGENT_TYPES.includes(event.type)) {
    return { ...base, reason: '主动消息已关闭' };
  }
  if (event.type === 'heartbeat.periodic') return { ...base, reason: '心跳仅静默更新' };
  if (event.type === 'input.clipboard_detected' || event.type === 'input.screenshot_shared') {
    if (!settings.clipboard && !settings.shareIntent) return { ...base, reason: '入口未授权' };
  }

  const cooldown = COOLDOWN_MINUTES[event.type] ?? 0;
  const last = lastDelivered[event.type] ?? 0;
  if (cooldown && Date.now() - last < cooldown * 60_000) {
    return { ...base, reason: `冷却中（${cooldown} 分钟）` };
  }

  const inQuiet = isQuietHours(quietHours);
  const inMeeting = snapshot.calendarHint?.isInMeetingNow === true;
  const driving = snapshot.motion?.currentActivity === 'automotive';
  // A call is the strongest "do not interrupt" signal there is: the user is
  // mid-sentence with someone else, so even Tier 2 waits.
  const contextBlocked =
    (inQuiet || inMeeting || driving || onCall) && !URGENT_TYPES.includes(event.type);
  if (contextBlocked) {
    return {
      ...base,
      tier: 1,
      reason: onCall ? '通话中' : inQuiet ? '免打扰时段' : inMeeting ? '会议中' : '驾车中',
    };
  }

  const tier =
    proactivity === 'urgent_only'
      ? URGENT_TYPES.includes(event.type)
        ? 2
        : 1
      : proactivity === 'proactive'
        ? 2
        : URGENT_TYPES.includes(event.type)
          ? 2
          : 1;

  const message = describe(event);
  return {
    eventId: event.eventId,
    tier,
    suppressed: false,
    title: message.title,
    body: message.body,
  };
}
