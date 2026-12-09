import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';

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
  placeCall,
  replyToNotification,
  runPhoneUseActions,
  sendSms,
} from '@/src/services/device/nativeAgent';
import {
  describeDeviceStatus,
  getPreciseLocation,
  readCurrentCity,
  readDeviceStatus,
  readHealthSummary,
} from '@/src/services/device/liveSensors';
import { scheduleLocalReminder, speakBriefing } from '@/src/services/device/deviceActions';
import { saveChecklist, toggleChecklistItem } from '@/src/db/checklists';

export async function dispatchDeviceTool(call: DeviceToolCallRequest): Promise<{ ok: boolean; message: string }> {
  const store = useContextStore.getState();

  switch (call.tool) {
    case 'device.get_device_status': {
      // Battery / charging / model read at call time. Answering "how much
      // battery" from the snapshot meant quoting a number that could be an hour
      // old, which reads as the agent lying about a phone that is plugged in.
      const status = await readDeviceStatus();
      return { ok: true, message: describeDeviceStatus(status) };
    }
    case 'device.get_current_city': {
      const place = await readCurrentCity();
      if (!place) {
        return { ok: false, message: '当前位置不可用（未授权定位，或暂时拿不到系统定位）' };
      }
      const label = [place.city, place.district, place.placeName].filter(Boolean).join(' · ');
      return { ok: true, message: label || place.address || '未知位置' };
    }
    case 'device.get_precise_location': {
      // Reads the GPS right now; the cached snapshot can be minutes old and the
      // agent asks for "precise" when it actually needs a fix.
      const location = await getPreciseLocation();
      if (!location) return { ok: false, message: '定位不可用（未授权，或暂时拿不到系统定位）' };
      const accuracy = location.accuracyM ? ` ±${Math.round(location.accuracyM)}m` : '';
      const note = location.source === 'snapshot' ? '（缓存位置）' : '';
      return {
        ok: true,
        message: `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}${accuracy}${note}`,
      };
    }
    case 'device.read_health_summary': {
      const health = readHealthSummary();
      if (health.unavailable) {
        return {
          ok: false,
          message: '未连接健康数据源（本机未安装 Health Connect / HealthKit 桥接）',
        };
      }
      const parts: string[] = [];
      if (health.sleepHours !== undefined) parts.push(`睡眠 ${health.sleepHours} 小时`);
      if (health.hrvMs !== undefined) parts.push(`HRV ${health.hrvMs}ms`);
      if (health.restingHeartRate !== undefined) parts.push(`静息心率 ${health.restingHeartRate}`);
      if (health.stepsToday !== undefined) parts.push(`今日步数 ${health.stepsToday}`);
      return { ok: true, message: parts.join(' · ') };
    }
    case 'device.schedule_local_reminder': {
      const result = await scheduleLocalReminder({
        title: String(call.args.title ?? 'Muse 提醒'),
        body: call.args.body ? String(call.args.body) : undefined,
        atIso: call.args.atIso
          ? String(call.args.atIso)
          : call.args.at
            ? new Date(String(call.args.at)).toISOString()
            : undefined,
      });
      if (!result.ok) return { ok: false, message: result.error ?? '提醒创建失败' };
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return { ok: true, message: `提醒已排期：${result.atIso}` };
    }
    case 'device.open_deep_link': {
      const url = String(call.args.url ?? 'https://mastra.ai');
      await Linking.openURL(url);
      return { ok: true, message: url };
    }
    case 'device.speak_briefing': {
      const result = await speakBriefing(String(call.args.text ?? ''));
      return { ok: result.ok, message: result.message };
    }
    case 'device.update_live_activity':
      // No live-activity surface exists on Android in this build; report the
      // truth so the agent does not assume the user is being shown something.
      return { ok: false, message: '当前版本没有常驻实时活动展示' };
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
    case 'device.create_shopping_checklist': {
      // `items` is the contract; the old hardcoded list is gone.
      const rawItems = call.args.items;
      const items = Array.isArray(rawItems)
        ? rawItems.map((item) => String(item)).filter(Boolean)
        : [];
      if (items.length === 0) {
        return { ok: false, message: '缺少 items 清单项' };
      }
      const checklist = await saveChecklist({
        title: String(call.args.title ?? '采购清单'),
        items,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return {
        ok: true,
        message: `已保存清单「${checklist.title}」共 ${checklist.items.length} 项`,
      };
    }
    case 'device.toggle_checklist_item': {
      const updated = await toggleChecklistItem(
        String(call.args.checklistId ?? ''),
        String(call.args.itemId ?? ''),
      );
      if (!updated) return { ok: false, message: '清单或条目不存在' };
      const done = updated.items.filter((item) => item.done).length;
      return { ok: true, message: `${done}/${updated.items.length} 项已完成` };
    }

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
      const result = await searchContact(String(call.args.query ?? ''));

      if (result.status === 'denied') {
        return {
          ok: false,
          // Naming the permission explicitly stops the model from retrying the
          // same lookup: the answer is not "no such person", it is "I am not
          // allowed to look".
          message: '未授予通讯录权限，无法查询联系人。请让用户在系统设置中允许「通讯录」权限后重试。',
        };
      }
      if (result.status === 'error') {
        return { ok: false, message: `查询联系人失败：${result.message}` };
      }
      if (result.status === 'empty') {
        return { ok: false, message: '没有匹配的联系人' };
      }

      // The phone numbers are the entire point of the lookup. The previous
      // message listed only names, so the model received "找到 1 位联系人：张三"
      // with no number and concluded the lookup had failed — then re-issued the
      // call with different phrasing, which is the four retries in a row.
      const lines = result.contacts.map((contact) => {
        const numbers = contact.phones.length ? contact.phones.join(' / ') : '无电话号码';
        const emails = contact.emails.length ? `（邮箱 ${contact.emails.join(' / ')}）` : '';
        return `${contact.name}：${numbers}${emails}`;
      });
      return {
        ok: true,
        message: `找到 ${result.contacts.length} 位联系人 · ${lines.join('；')}`,
      };
    }
    case 'device.send_sms': {
      // Same server-side contract as reply_notification: no approval, no send.
      if (!call.requiresUserConfirm && !call.preApproved) {
        return { ok: false, message: '发送短信必须先经用户批准' };
      }
      const phoneNumber = String(call.args.phoneNumber ?? '');
      const body = String(call.args.body ?? '');
      const result = await sendSms({
        phoneNumber,
        body,
        subscriptionId:
          typeof call.args.subscriptionId === 'number' ? call.args.subscriptionId : undefined,
      });
      if (result.ok) await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return { ok: result.ok, message: result.message ?? (result.ok ? '短信已处理' : '发送失败') };
    }
    case 'device.place_call': {
      if (!call.requiresUserConfirm && !call.preApproved) {
        return { ok: false, message: '拨打电话必须先经用户批准' };
      }
      const result = await placeCall({
        phoneNumber: String(call.args.phoneNumber ?? ''),
        mode: call.args.mode === 'dialer_only' ? 'dialer_only' : 'direct_call',
        speakerphone: call.args.speakerphone === true,
      });
      if (result.ok) await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      return { ok: result.ok, message: result.message ?? (result.ok ? '已处理' : '拨号失败') };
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
