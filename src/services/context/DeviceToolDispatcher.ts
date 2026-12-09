import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as Calendar from 'expo-calendar';
import * as Location from 'expo-location';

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
  getTelephonyPermissionState,
  getUsageSummary,
  hasAccessibilityEnabled,
  hasHealthConnectPermissions,
  hasNotificationAccess,
  hasUsageAccess,
  listInstalledApps,
  placeCall,
  readCallLog,
  readHealthConnect,
  readRecentScreenshotText,
  replyToNotification,
  runPhoneUseActions,
  sendSms,
} from '@/src/services/device/nativeAgent';
import {
  describeDeviceStatus,
  diagnoseLocation,
  getPreciseLocation,
  readCurrentCity,
  readDeviceStatus,
  readHealthSummary,
} from '@/src/services/device/liveSensors';
import { scheduleLocalReminder, speakBriefing } from '@/src/services/device/deviceActions';
import { promptPermission } from '@/src/services/context/permissionPrompts';
import { restorePIIValue } from '@/src/ai/local/piiRedaction';
import { saveChecklist, toggleChecklistItem } from '@/src/db/checklists';

export async function dispatchDeviceTool(call: DeviceToolCallRequest): Promise<{ ok: boolean; message: string }> {
  // Cloud tool arguments carry placeholders, never the real phone number or
  // contact name. Restore them here, at the last possible moment before native
  // code runs. Local callers pass real values and are unaffected.
  call = { ...call, args: restorePIIValue(call.args) };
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
        return {
          ok: false,
          message:
            '本次主动定位失败：系统没有返回新坐标（不是权限问题）。请确认「位置信息」总开关和「提高定位精度」已开，或到窗边/室外再试。',
        };
      }
      const label = [place.city, place.district, place.placeName].filter(Boolean).join(' · ');
      return { ok: true, message: label || place.address || '未知位置' };
    }
    case 'device.get_precise_location': {
      // Reads the GPS right now; the cached snapshot can be minutes old and the
      // agent asks for "precise" when it actually needs a fix.
      const location = await getPreciseLocation();
      if (!location) {
        const foreground = await Location.getForegroundPermissionsAsync().catch(() => null);
        if (!foreground?.granted) {
          promptPermission({
            permission: 'location',
            title: '精确位置',
            reason: '开启后我才能反推路况、判断你到家没有，并给街道级位置。',
            retry: { tool: 'device.get_precise_location', args: call.args },
          });
          return { ok: false, message: '需要精确位置权限：你可以直接在对话里的权限卡中开启。' };
        }
        // A granted permission with no fresh fix is not "unauthorized", and a
        // stale snapshot must not masquerade as the current position. Report the
        // failed active acquisition with the provider-level next step.
        const services = await Location.hasServicesEnabledAsync().catch(() => true);
        if (!services) {
          return {
            ok: false,
            message: '系统「位置信息」总开关是关的，请先打开，然后我再主动定位一次。',
          };
        }
        return {
          ok: false,
          message:
            '本次主动定位失败：系统没有在 18 秒内返回新坐标（权限已授权，总开关也开着）。' +
            '请打开系统「提高定位精度 / Wi-Fi 扫描」，或到窗边、室外重试；我不会用旧缓存冒充当前位置。',
        };
      }
      const accuracy = location.accuracyM ? ` ±${Math.round(location.accuracyM)}m` : '';
      const ageLabel =
        location.ageMs < 60_000
          ? `${Math.max(1, Math.round(location.ageMs / 1000))} 秒前`
          : `${Math.round(location.ageMs / 60_000)} 分钟前`;
      const note =
        location.source === 'gps'
          ? ''
          : location.activeFailed
            ? `（${ageLabel}的缓存；本次主动定位未拿到新坐标）`
            : `（${ageLabel}的近期缓存）`;
      return {
        ok: true,
        message: `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}${accuracy}${note}`,
      };
    }
    case 'device.location_diagnostics': {
      return { ok: true, message: await diagnoseLocation() };
    }
    case 'device.read_health_summary': {
      // Health Connect first: it is live and covers steps/HRV as well as the
      // sleep data the snapshot may carry. HealthKit does not exist on Android.
      const reading = await readHealthConnect();
      const live: string[] = [];
      if (reading.stepsToday !== null) live.push(`今日步数 ${reading.stepsToday}`);
      if (reading.hrvMs !== null) live.push(`HRV ${Math.round(reading.hrvMs)}ms`);
      if (reading.sleepHours !== null) live.push(`睡眠 ${reading.sleepHours} 小时`);
      if (reading.restingHeartRate !== null) live.push(`静息心率 ${reading.restingHeartRate}`);
      if (live.length > 0) return { ok: true, message: live.join(' · ') };

      const health = readHealthSummary();
      if (!health.unavailable) {
        const parts: string[] = [];
        if (health.sleepHours !== undefined) parts.push(`睡眠 ${health.sleepHours} 小时`);
        if (health.hrvMs !== undefined) parts.push(`HRV ${health.hrvMs}ms`);
        if (health.restingHeartRate !== undefined) parts.push(`静息心率 ${health.restingHeartRate}`);
        if (health.stepsToday !== undefined) parts.push(`今日步数 ${health.stepsToday}`);
        return { ok: true, message: parts.join(' · ') };
      }

      if (!reading.available) {
        return {
          ok: false,
          message:
            '本机没有可用的 Health Connect 数据源。Health Connect 是 Android 16 系统能力；若已停用，请在系统设置中重新启用后重试。',
        };
      }
      const granted = await hasHealthConnectPermissions();
      if (!granted) {
        promptPermission({
          permission: 'health',
          title: '健康数据',
          reason: '开启 Health Connect 后，我可以结合睡眠、步数与 HRV 调整提醒强度。',
          retry: { tool: 'device.read_health_summary', args: {} },
        });
        return {
          ok: false,
          message:
            '需要 Health Connect 授权：请在「健康数据」页允许 Muse 读取睡眠、静息心率、步数与 HRV，然后重试。',
        };
      }
      return {
        ok: false,
        message: 'Health Connect 已授权，但最近 24 小时没有可读的睡眠、心率或步数记录。',
      };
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
      const permission = await Calendar.getCalendarPermissionsAsync();
      if (!permission.granted) {
        promptPermission({
          permission: 'calendar',
          title: '日历',
          reason: '开启日历后，我可以核对会议冲突并反推出发时间。',
          retry: { tool: 'device.calendar_list_events', args: call.args },
        });
        return { ok: false, message: '需要日历权限：你可以直接在对话里的权限卡中开启。' };
      }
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
      const permission = await Calendar.getCalendarPermissionsAsync();
      if (!permission.granted) {
        promptPermission({
          permission: 'calendar',
          title: '日历',
          reason: '开启日历后，我可以写入会议、闹钟和行程提醒。',
        });
        return { ok: false, message: '需要日历权限：你可以直接在对话里的权限卡中开启。' };
      }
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
      const permission = await Calendar.getCalendarPermissionsAsync();
      if (!permission.granted) {
        promptPermission({
          permission: 'calendar',
          title: '日历',
          reason: '开启日历后，我才能删除或修改已有日程。',
        });
        return { ok: false, message: '需要日历权限：你可以直接在对话里的权限卡中开启。' };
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
      const telephony = await getTelephonyPermissionState().catch(() => ({ sms: false, call: false }));
      if (!telephony.sms) {
        promptPermission({
          permission: 'comms',
          title: '短信与拨号',
          reason: '开启后，经过你审批的短信才能真正发出。',
        });
        return { ok: false, message: '需要短信权限：请在对话里的权限卡中开启。' };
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
      const telephony = await getTelephonyPermissionState().catch(() => ({ sms: false, call: false }));
      if (!telephony.call) {
        promptPermission({
          permission: 'comms',
          title: '短信与拨号',
          reason: '开启后，经过你审批的电话才能真正拨出。',
        });
        return { ok: false, message: '需要拨号权限：请在对话里的权限卡中开启。' };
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
      if (!(await hasNotificationAccess())) {
        promptPermission({
          permission: 'notifications',
          title: '通知使用权',
          reason: '开启后我才能读取通知并在通知栏内静默回复。',
        });
        return { ok: false, message: '需要「通知使用权」：请在对话里的权限卡中开启。' };
      }
      const result = await replyToNotification(
        String(call.args.notificationKey ?? ''),
        String(call.args.replyText ?? ''),
      );
      return { ok: result.ok, message: result.ok ? '已通过通知栏静默发送' : result.error ?? '发送失败' };
    }
    case 'device.read_call_log': {
      const onlyMissed = call.args.type !== 'all';
      const limit = typeof call.args.limit === 'number' ? call.args.limit : 10;
      const result = await readCallLog(limit, onlyMissed);
      if (!result.ok) {
        if (result.code === 'PERMISSION_REQUIRED') {
          promptPermission({
            permission: 'call_log',
            title: '通话记录',
            reason: '开启后我能整理未接来电，并直接起草回电或短信。',
            retry: { tool: 'device.read_call_log', args: call.args },
          });
        }
        return {
          ok: false,
          message: result.message ?? '需要通话记录权限：请在对话里的权限卡中开启。',
        };
      }
      if (result.items.length === 0) {
        return { ok: true, message: onlyMissed ? '最近没有未接来电' : '最近没有通话记录' };
      }
      const lines = result.items.map(
        (entry) => `${entry.type} ${entry.name ?? entry.number} · ${new Date(entry.at).toLocaleString()}`,
      );
      return {
        ok: true,
        message: `最近 ${result.items.length} 条通话：${lines.join('；')}`,
      };
    }
    case 'device.list_installed_apps': {
      const query = typeof call.args.query === 'string' ? call.args.query : undefined;
      const result = await listInstalledApps(query);
      if (!result.ok) return { ok: false, message: result.message ?? '读取应用列表失败' };
      if (result.items.length === 0) return { ok: true, message: '没有匹配的可启动应用' };
      return {
        ok: true,
        message: `已安装 ${result.items.length} 个可启动应用：${result.items
          .map((app) => `${app.label}(${app.packageName})`)
          .join('、')}`,
      };
    }
    case 'device.read_recent_screenshot': {
      const result = await readRecentScreenshotText();
      if (!result.ok) {
        if (result.code === 'PERMISSION_REQUIRED') {
          promptPermission({
            permission: 'photos',
            title: '最近截图',
            reason: '只读取最新一张截图并在本机 OCR，图片不会上传。',
            retry: { tool: 'device.read_recent_screenshot', args: call.args },
          });
        }
        return {
          ok: false,
          message:
            result.code === 'NO_SCREENSHOT'
              ? '没有找到最近的截图'
              : result.message ?? '读取截图失败',
        };
      }
      return {
        ok: true,
        message: `最近截图（${result.takenAt ?? '时间未知'}）的 OCR 文本：${
          result.text?.trim() || '（未识别到文字）'
        }`,
      };
    }
    case 'device.get_usage_summary': {      const usage = await getUsageSummary((call.args.range as 'today' | 'last_24h') ?? 'today');
      if (usage.length === 0) {
        promptPermission({
          permission: 'usage',
          title: '使用情况访问',
          reason: '开启后我能感知前台 App 与屏幕时间，判断你在开会、看视频还是该休息了。',
          retry: { tool: 'device.get_usage_summary', args: call.args },
        });
        return { ok: false, message: '需要「使用情况访问」权限：请在对话里的权限卡中开启。' };
      }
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
      if (!(await hasAccessibilityEnabled())) {
        promptPermission({
          permission: 'accessibility',
          title: '无障碍服务',
          reason: '开启后我才能跨 App 代你点击、填写并完成真正的操作。',
        });
        return { ok: false, message: '需要无障碍服务：请在对话里的权限卡中开启。' };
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
      // Location and calendar are the two grants the agent asks about most, and
      // omitting them made it tell the user "定位压根没授权" on a phone whose
      // precise location was already granted. Report every grant the tools use.
      const [accessibility, notification, usage, foreground, background, calendarGranted, telephony] =
        await Promise.all([
          hasAccessibilityEnabled(),
          hasNotificationAccess(),
          hasUsageAccess(),
          Location.getForegroundPermissionsAsync()
            .then((result) => result.granted)
            .catch(() => false),
          Location.getBackgroundPermissionsAsync()
            .then((result) => result.granted)
            .catch(() => false),
          Calendar.getCalendarPermissionsAsync()
            .then((result) => result.granted)
            .catch(() => false),
          getTelephonyPermissionState().catch(() => ({ sms: false, call: false })),
        ]);
      const locationLabel = foreground
        ? background
          ? '始终允许'
          : '仅使用中'
        : '未授权';
      return {
        ok: true,
        message:
          `定位 ${locationLabel}（精确位置${foreground ? '已授权' : '未授权'}）` +
          ` · 日历 ${calendarGranted ? '开' : '关'}` +
          ` · 短信 ${telephony.sms ? '开' : '关'}` +
          ` · 拨号 ${telephony.call ? '开' : '关'}` +
          ` · 无障碍 ${accessibility ? '开' : '关'}` +
          ` · 通知使用权 ${notification ? '开' : '关'}` +
          ` · 使用统计 ${usage ? '开' : '关'}`,
      };
    }

    default:
      return { ok: false, message: `unsupported tool: ${call.tool}` };
  }
}
