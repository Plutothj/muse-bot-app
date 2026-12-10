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
  'geofence.enter': 45,
  'geofence.exit': 45,
  'input.clipboard_detected': 5,
  'input.screenshot_shared': 5,
  'heartbeat.periodic': 30,
};

const URGENT_TYPES: ContextEventEnvelope['type'][] = [
  'location.city_changed',
  'device.battery_low',
  'parking.detected',
];

function describe(
  event: ContextEventEnvelope,
  snapshot: LiveContextSnapshot,
): { title: string; body: string } {
  switch (event.type) {
    case 'geofence.exit': {
      const place = String(event.payload.label ?? '家');
      const rain = typeof event.payload.rainSummary === 'string' ? event.payload.rainSummary : '';
      if (rain) return { title: `离开${place}`, body: rain };
      const battery = snapshot.device?.batteryLevel;
      if (typeof battery === 'number' && battery <= 30 && !snapshot.device?.isCharging) {
        return {
          title: `离开${place}`,
          body: `刚离开${place}，当前电量 ${Math.round(battery)}%，出门记得带充电宝。`,
        };
      }
      return { title: `离开${place}`, body: `已离开${place}。` };
    }
    case 'geofence.enter': {
      const place = String(event.payload.label ?? '常去的地点');
      const parcels = Number(event.payload.parcels ?? 0);
      return {
        title: parcels > 0 ? `到${place}顺路取件` : `到达${place}`,
        body:
          parcels > 0
            ? `快到${place}了，本地记录到 ${parcels} 个待取快递${
                event.payload.pickupCode ? `（取件码 ${String(event.payload.pickupCode)}）` : ''
              }。`
            : `已到达「${place}」。`,
      };
    }
    case 'location.city_changed':
      return {
        title: '跨城抵达',
        body: `刚到${String(event.payload.to ?? '新城市')}。需要我整理天气、酒店和接下来的行程吗？`,
      };
    case 'parking.detected':
      return {
        title: '停车位已记录',
        body: `检测到下车步行，已记住停车点${event.payload.note ? `：${String(event.payload.note)}` : ''}。`,
      };
    case 'activity.ended':
      return {
        title: '运动完成',
        body: `本次${String(event.payload.activity ?? '运动')} ${String(event.payload.durationMinutes ?? 0)} 分钟，已更新记录。`,
      };
    case 'health.sleep_synced':
      return {
        title: '睡眠建议',
        body: `昨晚睡了 ${String(event.payload.sleepHours ?? '—')} 小时，今天建议适当放缓强度。`,
      };
    case 'health.sedentary_alert':
      return {
        title: '久坐提醒',
        body: `已连续静止 ${String(event.payload.minutes ?? 0)} 分钟，起来活动 2 分钟喝口水吧。`,
      };
    case 'device.battery_low':
      return { title: '电量预警', body: '电量低于 18%，附近没有充电器，建议现在充电。' };
    case 'input.screenshot_shared':
      return { title: '截屏已识别', body: '已本地识别分享内容，随时可在对话中继续处理。' };
    case 'input.clipboard_detected': {
      const kind = String(event.payload.kind ?? '');
      const match = String(event.payload.match ?? '');
      const amount = String(event.payload.amount ?? '');
      if (kind === 'parcel') {
        return {
          title: '识别到取件码',
          body: `剪贴板里是取件码 ${match}，要开始盯取件动态吗？`,
        };
      }
      if (kind === 'flight') {
        return { title: '识别到航班号', body: `剪贴板里是航班 ${match}，要帮你查动态吗？` };
      }
      if (kind === 'bill') {
        return {
          title: '识别到一笔账单',
          body: `剪贴板里像是一笔 ¥${amount} 的支出，要记一笔吗？`,
        };
      }
      if (kind === 'url') {
        return { title: '识别到链接', body: `剪贴板里是 ${match} 的链接，要我看看吗？` };
      }
      return {
        title: '识别到单号',
        body: `剪贴板里是 ${match || '一个单号'}，要开始盯动态吗？`,
      };
    }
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

  const hasParcels = event.type === 'geofence.enter' && Number(event.payload.parcels ?? 0) > 0;
  const hasLowExitBattery =
    event.type === 'geofence.exit' &&
    typeof snapshot.device?.batteryLevel === 'number' &&
    snapshot.device.batteryLevel <= 30 &&
    !snapshot.device?.isCharging;
  const hasRealRain =
    event.type === 'geofence.exit' && typeof event.payload.rainSummary === 'string' && event.payload.rainSummary.length > 0;
  const isUrgent = URGENT_TYPES.includes(event.type) || hasParcels;

  if (proactivity === 'off' && !isUrgent) {
    return { ...base, reason: '主动消息已关闭' };
  }
  if (event.type === 'heartbeat.periodic') return { ...base, reason: '心跳仅静默更新' };
  if (event.type === 'input.clipboard_detected' || event.type === 'input.screenshot_shared') {
    if (!settings.clipboard && !settings.shareIntent) return { ...base, reason: '入口未授权' };
  }

  // Composite check: don't buzz on plain fence enter/exit without a real signal
  // unless user explicitly turned on "proactive" mode.
  if (event.type === 'geofence.exit' && !hasRealRain && !hasLowExitBattery && proactivity !== 'proactive') {
    return { ...base, tier: 0, reason: '无降雨/低电等风险，静默记录' };
  }
  if (event.type === 'geofence.enter' && !hasParcels && proactivity !== 'proactive') {
    return { ...base, tier: 0, reason: '无待取件/顺路事项，静默记录' };
  }

  const cooldown = COOLDOWN_MINUTES[event.type] ?? 0;
  const last = lastDelivered[event.type] ?? 0;
  if (cooldown && Date.now() - last < cooldown * 60_000) {
    return { ...base, reason: `冷却中（${cooldown} 分钟）` };
  }

  const inQuiet = isQuietHours(quietHours);
  const inMeeting = snapshot.calendarHint?.isInMeetingNow === true;
  const driving = snapshot.motion?.currentActivity === 'automotive';
  const contextBlocked = (inQuiet || inMeeting || driving || onCall) && !isUrgent;
  if (contextBlocked) {
    return {
      ...base,
      tier: 1,
      reason: onCall ? '通话中' : inQuiet ? '免打扰时段' : inMeeting ? '会议中' : '驾车中',
    };
  }

  const tier =
    proactivity === 'urgent_only'
      ? isUrgent
        ? 2
        : 1
      : proactivity === 'proactive'
        ? 2
        : isUrgent || hasRealRain || hasLowExitBattery
          ? 2
          : 1;

  const message = describe(event, snapshot);
  return {
    eventId: event.eventId,
    tier,
    suppressed: false,
    title: message.title,
    body: message.body,
  };
}
