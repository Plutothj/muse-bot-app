import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { Alert } from 'react-native';

import { useContextStore } from '@/src/store/useContextStore';
import type { DeviceToolCallRequest } from '@/src/types/deviceTools';
import {
  calendarDeleteEvent,
  calendarListEvents,
  calendarUpsertEvent,
  findConflicts,
  setAlarmOrTimer,
  searchContact,
} from '@/src/services/device/calendarTools';
import {
  getUsageSummary,
  hasAccessibilityEnabled,
  hasNotificationAccess,
  hasUsageAccess,
  replyToNotification,
  runPhoneUseActions,
} from '@/src/services/device/nativeAgent';

export async function dispatchDeviceTool(call: DeviceToolCallRequest): Promise<{ ok: boolean; message: string }> {
  const store = useContextStore.getState();

  switch (call.tool) {
    case 'device.get_precise_location': {
      const location = store.snapshot.location;
      return {
        ok: true,
        message: location?.lat ? `${location.lat.toFixed(4)}, ${location.lng?.toFixed(4)}` : '定位不可用',
      };
    }
    case 'device.read_health_summary':
      return {
        ok: true,
        message: `睡眠 ${store.snapshot.health?.lastNightSleepHours ?? '—'} 小时 · HRV ${store.snapshot.health?.hrvMs ?? '—'}ms`,
      };
    case 'device.schedule_local_reminder':
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('已创建提醒', String(call.args.title ?? 'Muse 提醒'));
      return { ok: true, message: 'reminder scheduled' };
    case 'device.open_deep_link': {
      const url = String(call.args.url ?? 'https://mastra.ai');
      await Linking.openURL(url);
      return { ok: true, message: url };
    }
    case 'device.speak_briefing':
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Alert.alert('语音播报', String(call.args.text ?? '今日简报已准备好。'));
      return { ok: true, message: 'briefing spoken' };
    case 'device.update_live_activity':
      return { ok: true, message: `live activity: ${String(call.args.status ?? 'updated')}` };
    case 'device.save_parking_pin': {
      const lat = Number(call.args.lat ?? 0);
      const lng = Number(call.args.lng ?? 0);
      store.simulateScenario({
        id: 'parking-pin',
        label: '保存停车位',
        group: '出行与天气',
        eventType: 'parking.detected',
        payload: { lat, lng, note: call.args.note },
        snapshotDelta: { parkingPin: { lat, lng, savedAt: new Date().toISOString(), note: String(call.args.note ?? '') } },
      });
      return { ok: true, message: 'parking pin saved' };
    }
    case 'device.create_shopping_checklist':
      Alert.alert('采购清单', '咖啡豆、垃圾袋、牛奶');
      return { ok: true, message: 'checklist created' };

    // --- L1: system calendar, alarms, contacts ---
    case 'device.calendar_list_events': {
      const events = await calendarListEvents({
        startDateIso: String(call.args.startDateIso ?? new Date().toISOString()),
        endDateIso: String(
          call.args.endDateIso ?? new Date(Date.now() + 7 * 864e5).toISOString(),
        ),
      });
      const conflicts = findConflicts(events);
      return {
        ok: true,
        message:
          events.length === 0
            ? '该时间段没有日程'
            : `找到 ${events.length} 个日程${conflicts.length ? `，其中 ${conflicts.length} 组时间冲突` : ''}`,
      };
    }
    case 'device.calendar_upsert_event': {
      const result = await calendarUpsertEvent({
        eventId: call.args.eventId as string | undefined,
        title: String(call.args.title ?? '新日程'),
        startDateIso: String(call.args.startDateIso ?? new Date().toISOString()),
        endDateIso: String(
          call.args.endDateIso ?? new Date(Date.now() + 3600_000).toISOString(),
        ),
        location: call.args.location as string | undefined,
        notes: call.args.notes as string | undefined,
        alarmOffsetsMinutes: call.args.alarmOffsetsMinutes as number[] | undefined,
      });
      return { ok: result.ok, message: result.ok ? `日程已保存 (${result.eventId})` : result.error ?? '写入失败' };
    }
    case 'device.calendar_delete_event': {
      // Deletion is irreversible: the call must arrive pre-approved.
      if (!call.requiresUserConfirm) {
        return { ok: false, message: '删除日程需要用户在审批卡中确认' };
      }
      const result = await calendarDeleteEvent({ eventId: String(call.args.eventId ?? '') });
      return { ok: result.ok, message: result.ok ? '日程已删除' : result.error ?? '删除失败' };
    }
    case 'device.set_alarm_or_timer': {
      const result = await setAlarmOrTimer({
        mode: (call.args.mode as 'alarm' | 'timer') ?? 'alarm',
        hour: call.args.hour as number | undefined,
        minute: call.args.minute as number | undefined,
        durationSec: call.args.durationSec as number | undefined,
        label: String(call.args.label ?? 'Muse 提醒'),
      });
      return { ok: result.ok, message: result.ok ? '系统闹钟已设置' : result.error ?? '设置失败' };
    }
    case 'device.search_contact': {
      const contacts = await searchContact(String(call.args.query ?? ''));
      return {
        ok: true,
        message: contacts.length
          ? `找到 ${contacts.length} 位联系人：${contacts.map((c) => c.name).join('、')}`
          : '没有匹配的联系人',
      };
    }

    // --- L2: notification reply + usage stats ---
    case 'device.reply_notification': {
      if (!call.requiresUserConfirm) {
        return { ok: false, message: '代发回复必须先经用户批准' };
      }
      const result = await replyToNotification(
        String(call.args.notificationKey ?? ''),
        String(call.args.replyText ?? ''),
      );
      return { ok: result.ok, message: result.ok ? '已通过通知栏静默发送' : result.error ?? '发送失败' };
    }
    case 'device.get_usage_summary': {
      const usage = await getUsageSummary((call.args.range as 'today' | 'last_24h') ?? 'today');
      if (usage.length === 0) return { ok: false, message: '未授权使用情况访问权限' };
      return {
        ok: true,
        message: usage.map((entry) => `${entry.label} ${entry.minutes} 分钟`).join(' · '),
      };
    }

    // --- L3: accessibility phone-use automation ---
    case 'device.android_phone_use': {
      const actions = call.args.actions;
      if (!Array.isArray(actions) || actions.length === 0) {
        return { ok: false, message: '缺少 actions 动作列表' };
      }
      const result = await runPhoneUseActions(actions);
      if (!result.ok) {
        return { ok: false, message: result.error ?? `执行中断（已完成 ${result.steps} 步）` };
      }
      return {
        ok: true,
        message: `已完成 ${result.steps} 步无障碍操作`,
      };
    }
    case 'device.android_permission_status': {
      const [accessibility, notification, usage] = await Promise.all([
        hasAccessibilityEnabled(),
        hasNotificationAccess(),
        hasUsageAccess(),
      ]);
      return {
        ok: true,
        message: `无障碍 ${accessibility ? '开' : '关'} · 通知使用权 ${notification ? '开' : '关'} · 使用统计 ${usage ? '开' : '关'}`,
      };
    }

    default:
      return { ok: false, message: `unsupported tool: ${call.tool}` };
  }
}
