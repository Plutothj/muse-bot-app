import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as Calendar from 'expo-calendar';
import * as Clipboard from 'expo-clipboard';

import { useContextStore } from '@/src/store/useContextStore';
import type { DeviceToolCallRequest } from '@/src/types/deviceTools';
import {
  calendarDeleteEvent,
  calendarListEvents,
  calendarUpsertEvent,
  findConflicts,
  getAlarmsSummary,
  setAlarmOrTimer,
  searchContact,
} from '@/src/services/device/calendarTools';
import {
  endPhoneUseSession,
  getAccessibilityState,
  getUsageSummary,
  hasNotificationAccess,
  hasUsageAccess,
  isForegroundServiceRunning,
  listInstalledApps,
  placeCall,
  readCallLog,
  readRecentScreenshotText,
  readUiTree,
  replyToNotification,
  runPhoneUseActions,
  sendSms,
  startDeviceChannelService,
} from '@/src/services/device/nativeAgent';
import {
  describeDeviceStatus,
  diagnoseLocation,
  getPreciseLocation,
  hasForegroundLocationGrant,
  isLocationServicesOn,
  readCurrentCityDetailed,
  readDeviceStatus,
  readHealthSummary,
  syncHealthSnapshot,
} from '@/src/services/device/liveSensors';
import { scheduleLocalReminder, speakBriefing } from '@/src/services/device/deviceActions';
import { promptPermission } from '@/src/services/context/permissionPrompts';
import {
  compressAccessibilityTree,
  type RawUiNode,
} from '@/src/ai/local/localIntelligenceHub';
import { collectDevicePermissionSummary } from '@/src/services/permissions/orchestrator';
import { restorePIIValue } from '@/src/ai/local/piiRedaction';
import { saveChecklist, toggleChecklistItem } from '@/src/db/checklists';

let phoneUseSessionActive = false;

/**
 * Maps the native compressed tree (`{id,type,text,bounds,clickable,...}`) into
 * the local compressor's shape and keeps only the actionable targets.
 *
 * The raw tree is what carries unrelated on-screen text (other people's chat
 * messages, account details), so it never leaves the phone; the cloud plans
 * against `targets` only (v2 spec 4.2).
 */
function compressScreenForCloud(screen: {
  packageName: string;
  screenHash: string;
  nodes: unknown[];
}): Record<string, unknown> {
  const raw: RawUiNode[] = screen.nodes.map((node, index) => {
    const record = (node ?? {}) as Record<string, unknown>;
    return {
      id: String(record.id ?? `node-${index}`),
      role: String(record.type ?? 'view'),
      text: typeof record.text === 'string' ? record.text : undefined,
      clickable: record.clickable === true,
      editable: record.editable === true,
      bounds:
        Array.isArray(record.bounds) && record.bounds.length === 4
          ? (record.bounds as [number, number, number, number])
          : undefined,
    };
  });
  const compressed = compressAccessibilityTree(raw);
  return {
    packageName: screen.packageName,
    screenHash: screen.screenHash,
    targets: compressed.targets,
    // Short redacted text nodes (amounts, statuses) keep read-the-screen tasks
    // working without shipping the whole tree.
    readableTexts: compressed.readableTexts,
    ...(compressed.localMicroAction ? { localMicroAction: compressed.localMicroAction } : {}),
  };
}

export function isPhoneUseSessionActive(): boolean {
  return phoneUseSessionActive;
}

export function markPhoneUseTakeover(): void {
  phoneUseSessionActive = false;
}

export async function finishPhoneUseSessionIfActive(returnToApp = true): Promise<void> {
  if (!phoneUseSessionActive) return;
  phoneUseSessionActive = false;
  await endPhoneUseSession(returnToApp).catch(() => undefined);
}

export async function dispatchDeviceTool(
  call: DeviceToolCallRequest,
): Promise<{ ok: boolean; message: string; data?: Record<string, unknown> }> {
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
      const result = await readCurrentCityDetailed();
      if (result.status === 'permission_required') {
        promptPermission({
          permission: 'location',
          title: '位置与地理围栏',
          reason: '开启位置权限后，我才能感知你当前所在城市与街道，帮你查天气、附近地点和路况。',
          retry: { tool: 'device.get_current_city', args: call.args },
        });
        return { ok: false, message: '未授予位置权限：已在对话中弹出权限卡，请开启后继续。' };
      }
      if (result.status === 'services_disabled') {
        return {
          ok: false,
          message: '手机系统「位置信息」总开关已关闭，请先在下拉快捷面板或系统设置里打开总开关后再试。',
        };
      }
      if (result.status === 'no_fix') {
        return {
          ok: false,
          message:
            '本次主动定位超时：权限与总开关都正常，但系统未在 10 秒内返回坐标。可调用 device.location_diagnostics 查看定位源，或到窗边重试。',
        };
      }
      const label = [result.city, result.district, result.placeName].filter(Boolean).join(' · ');
      return {
        ok: true,
        message: label || result.address || '未知位置',
        data: { lat: result.lat, lng: result.lng, city: result.city, provider: result.provider },
      };
    }
    case 'device.get_precise_location': {
      if (!(await hasForegroundLocationGrant())) {
        promptPermission({
          permission: 'location',
          title: '位置与地理围栏',
          reason: '开启位置权限后，我才能反推实时路况、判断你是否到家，并提供精准周边检索。',
          retry: { tool: 'device.get_precise_location', args: call.args },
        });
        return { ok: false, message: '未授予位置权限：你可以直接在对话里的权限卡中开启。' };
      }
      if (!(await isLocationServicesOn())) {
        return {
          ok: false,
          message: '系统「位置信息」总开关是关的，请先打开，然后我再重新定位。',
        };
      }
      const location = await getPreciseLocation();
      if (!location) {
        return {
          ok: false,
          message:
            '本次主动定位失败：系统没有返回新坐标（权限与总开关均已开）。请确认系统「提高定位精度 / Wi-Fi 扫描」已开启，或到窗边重试。',
        };
      }
      const accuracy = location.accuracyM ? ` ±${Math.round(location.accuracyM)}m` : '';
      const providerTag = location.provider ? ` [${location.provider}]` : '';
      const ageLabel =
        location.ageMs < 60_000
          ? `${Math.max(1, Math.round(location.ageMs / 1000))} 秒前`
          : `${Math.round(location.ageMs / 60_000)} 分钟前`;
      const note =
        location.source === 'gps'
          ? ''
          : location.activeFailed
            ? `（${ageLabel}的缓存；本次实时定位未拿到新坐标）`
            : `（${ageLabel}的近期缓存）`;
      return {
        ok: true,
        message: `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}${accuracy}${providerTag}${note}`,
        data: { lat: location.lat, lng: location.lng, accuracyM: location.accuracyM, provider: location.provider },
      };
    }
    case 'device.location_diagnostics': {
      return { ok: true, message: await diagnoseLocation() };
    }
    case 'device.read_health_summary': {
      const synced = await syncHealthSnapshot();
      if (synced.updated) {
        const parts: string[] = [];
        if (synced.stepsToday !== undefined) parts.push(`今日步数 ${synced.stepsToday}`);
        if (synced.distanceKm !== undefined) parts.push(`约 ${synced.distanceKm} km`);
        if (synced.activeCaloriesKcal !== undefined) parts.push(`活动消耗约 ${synced.activeCaloriesKcal} kcal`);
        if (synced.currentActivity) {
          const actLabel =
            synced.currentActivity === 'running'
              ? '跑步中'
              : synced.currentActivity === 'walking'
                ? '步行中'
                : '静止';
          parts.push(`当前状态 ${actLabel}`);
        }
        if (synced.sedentaryMinutes !== undefined) parts.push(`久坐 ${synced.sedentaryMinutes} 分钟`);
        if (synced.restingHeartRate !== undefined) parts.push(`心率 ${synced.restingHeartRate} bpm`);
        return {
          ok: true,
          message: parts.join(' · '),
          data: synced as unknown as Record<string, unknown>,
        };
      }

      const health = readHealthSummary();
      if (!health.unavailable) {
        const parts: string[] = [];
        if (health.stepsToday !== undefined) parts.push(`今日步数 ${health.stepsToday}`);
        if (health.restingHeartRate !== undefined) parts.push(`心率 ${health.restingHeartRate} bpm`);
        if (health.sleepHours !== undefined) parts.push(`睡眠 ${health.sleepHours} 小时`);
        return { ok: true, message: parts.join(' · ') };
      }

      promptPermission({
        permission: 'motion',
        title: '运动与健康数据',
        reason: '开启系统「健身运动」权限后，我可直接读取手机硬件计步器与活动健康数据（无需 Health Connect）。',
        retry: { tool: 'device.read_health_summary', args: {} },
      });
      return {
        ok: false,
        message: '需要「运动与健康数据」系统权限：请在对话里的权限卡中开启后重试。',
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
      if (!result.ok) {
        if (result.error === '通知权限未开启') {
          promptPermission({
            permission: 'post_notifications',
            title: '允许发送通知',
            reason: '开启通知权限后，定时提醒与后台任务结果才能准时弹出提醒你。',
          });
        }
        return { ok: false, message: result.error ?? '提醒创建失败' };
      }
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
      const permission = await Calendar.getCalendarPermissions();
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
      const permission = await Calendar.getCalendarPermissions();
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
      return {
        ok: result.ok,
        message: result.ok ? `日程已保存 (${result.eventId})` : result.error ?? '写入失败',
        ...(result.ok && result.eventId ? { data: { eventId: result.eventId } } : {}),
      };
    }
    case 'device.calendar_delete_event': {
      // Deletion is irreversible: the call must arrive pre-approved.
      if (!call.requiresUserConfirm) {
        return { ok: false, message: '删除日程需要用户在审批卡中确认' };
      }
      const permission = await Calendar.getCalendarPermissions();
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
        skipUi: typeof call.args.skipUi === 'boolean' ? call.args.skipUi : true,
      });
      return {
        ok: result.ok,
        message: result.ok ? result.message ?? '系统闹钟已设置' : result.error ?? '设置失败',
      };
    }
    case 'device.get_alarms': {
      return getAlarmsSummary();
    }
    case 'device.search_contact': {
      const result = await searchContact(String(call.args.query ?? ''));

      if (result.status === 'denied') {
        promptPermission({
          permission: 'contacts',
          title: '通讯录读取',
          reason: '开启通讯录权限后，我才能按姓名准确匹配手机号与邮箱，避免发错人。',
          retry: { tool: 'device.search_contact', args: call.args },
        });
        return {
          ok: false,
          // Naming the permission explicitly stops the model from retrying the
          // same lookup: the answer is not "no such person", it is "I am not
          // allowed to look".
          message: '未授予通讯录权限：已在对话中弹出权限卡，请开启后重试。',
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
      if (!call.requiresUserConfirm && !call.preApproved) {
        return { ok: false, message: '发送短信必须先经用户批准' };
      }
      const phoneNumber = String(call.args.phoneNumber ?? '');
      const body = String(call.args.body ?? '');
      // Let PhoneCommsHelper run even without SEND_SMS: it gracefully falls
      // back to opening the system SMS composer prefilled so an already-approved
      // action still succeeds instead of stranding the user.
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
      // Both `dialer_only` (zero permissions needed) and missing CALL_PHONE
      // gracefully open the system dialer prefilled via PhoneCommsHelper.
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
          permission: 'notification_listener',
          title: '通知使用权',
          reason: '开启后我才能读取通知并在通知栏内静默回复，验证码仍会本地过滤。',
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
    case 'device.get_usage_summary': {
      if (!(await hasUsageAccess())) {
        promptPermission({
          permission: 'usage',
          title: '使用情况访问',
          reason: '开启后我能感知前台 App 与屏幕时间，判断你在开会、看视频还是该休息了。',
          retry: { tool: 'device.get_usage_summary', args: call.args },
        });
        return { ok: false, message: '需要「使用情况访问」权限：请在对话里的权限卡中开启。' };
      }
      const usage = await getUsageSummary((call.args.range as 'today' | 'last_24h') ?? 'today');
      if (usage.length === 0) {
        return { ok: true, message: '该时间段内暂无应用使用记录' };
      }
      return {
        ok: true,
        message: usage.map((entry) => `${entry.label} ${entry.minutes} 分钟`).join(' · '),
      };
    }

    // --- Clipboard (foreground only) ---
    case 'device.read_clipboard': {
      // Android 10+ only blocks clipboard reads for apps that are NOT in the
      // foreground, so an explicit question in chat is exactly the allowed case.
      // Credential-shaped content is never forwarded to the cloud.
      const hasString = await Clipboard.hasStringAsync().catch(() => false);
      const text = hasString ? (await Clipboard.getStringAsync().catch(() => '')).trim() : '';
      if (!text) {
        return { ok: true, message: '剪贴板当前是空的', data: { text: '', length: 0 } };
      }
      if (
        /(验证码|校验码|动态码|一次性密码|登录码|OTP|verification\s*code|password|密码)/i.test(text)
      ) {
        return {
          ok: false,
          message: '剪贴板内容看起来是验证码或密码，出于安全考虑不在云端读取，请手动粘贴到输入框',
          data: { blocked: true },
        };
      }
      const preview = text.slice(0, 400);
      return {
        ok: true,
        message: `剪贴板有 ${text.length} 个字符`,
        data: { text: preview, length: text.length, truncated: text.length > preview.length },
      };
    }

    // --- L3: accessibility phone-use automation ---
    case 'device.read_ui_tree': {      const a11y = await getAccessibilityState();
      if (!a11y.serviceConnected) {
        if (!a11y.settingsEnabled) {
          promptPermission({
            permission: 'accessibility',
            title: '无障碍服务',
            reason: '开启无障碍服务后，我才能查看当前屏幕控件并代你操作。',
          });
          return { ok: false, message: '无障碍服务未开启：请在对话里的权限卡中开启。' };
        }
        return {
          ok: false,
          message:
            '系统无障碍开关已开但后台服务实例未连接（可能被系统省电策略回收），请在「手机系统设置 → 无障碍 → Muse 自动化」中关闭后重新打开一次。',
        };
      }
      const tree = await readUiTree();
      if (!tree) {
        return {
          ok: false,
          message: '当前界面无法读取（可能是系统设置/安全敏感页面受保护，或窗口尚未就绪）。',
        };
      }
      const compressedTree = compressScreenForCloud(tree);
      const targetCount = Array.isArray(compressedTree.targets) ? compressedTree.targets.length : 0;
      return {
        ok: true,
        message: `当前前台应用 ${tree.packageName}（${tree.nodes.length} 个节点，本地压缩为 ${targetCount} 个可操作目标）`,
        data: compressedTree,
      };
    }
    case 'device.android_phone_use': {
      const actions = call.args.actions;
      if (!Array.isArray(actions) || actions.length === 0) {
        return { ok: false, message: '缺少 actions 动作列表' };
      }
      const a11y = await getAccessibilityState();
      if (!a11y.serviceConnected) {
        if (!a11y.settingsEnabled) {
          promptPermission({
            permission: 'accessibility',
            title: '无障碍服务',
            reason: '开启后我才能跨 App 代你点击、填写并完成真正的操作。',
          });
          return { ok: false, message: '需要无障碍服务：请在对话里的权限卡中开启。' };
        }
        return {
          ok: false,
          message:
            '无障碍开关已开但服务未连接（被系统省电回收），请在系统「无障碍 → Muse 自动化」中重新开关一次即可恢复。',
        };
      }
      // Keep WS alive when driving another app into the foreground.
      if (!(await isForegroundServiceRunning())) {
        await startDeviceChannelService().catch(() => false);
      }
      const hasTakeover = actions.some(
        (item) =>
          item &&
          typeof item === 'object' &&
          (item as { action?: unknown }).action === 'request_human_takeover',
      );
      const hasDone = actions.some(
        (item) =>
          item && typeof item === 'object' && (item as { action?: unknown }).action === 'done',
      );
      phoneUseSessionActive = true;
      const result = await runPhoneUseActions(actions);
      if (hasTakeover || hasDone) {
        phoneUseSessionActive = false;
      }
      if (!result.ok) {
        return {
          ok: false,
          message: result.error ?? `执行中断（已完成 ${result.steps} 步）`,
          ...(result.afterScreen
            ? { data: { afterScreen: compressScreenForCloud(result.afterScreen) } }
            : {}),
        };
      }
      return {
        ok: true,
        message: `已完成 ${result.steps} 步无障碍操作`,
        ...(result.afterScreen
          ? { data: { afterScreen: compressScreenForCloud(result.afterScreen) } }
          : {}),
      };
    }
    case 'device.android_permission_status': {
      const summary = await collectDevicePermissionSummary();
      const locLabel =
        summary.location === 'always'
          ? '始终允许'
          : summary.location === 'foreground'
            ? '仅使用时'
            : '未授权';
      const photoLabel =
        summary.photos === 'granted' ? '开' : summary.photos === 'limited' ? '仅所选' : '关';
      return {
        ok: true,
        message:
          `发通知 ${summary.postNotifications ? '开' : '关'}` +
          ` · 定位 ${locLabel}` +
          ` · 电池白名单 ${summary.batteryExempt ? '开' : '关'}` +
          ` · 日历 ${summary.calendar ? '开' : '关'}` +
          ` · 运动健康 ${summary.motion ? '开' : '关'}` +
          ` · 通讯录 ${summary.contacts ? '开' : '关'}` +
          ` · 麦克风 ${summary.microphone ? '开' : '关'}` +
          ` · 相机 ${summary.camera ? '开' : '关'}` +
          ` · 短信 ${summary.sms ? '开' : '关'}` +
          ` · 拨号 ${summary.call ? '开' : '关'}` +
          ` · 通话记录 ${summary.callLog ? '开' : '关'}` +
          ` · 截图 ${photoLabel}` +
          ` · 无障碍 ${summary.accessibility ? '开' : '关'}` +
          ` · 通知使用权 ${summary.notificationListener ? '开' : '关'}` +
          ` · 使用统计 ${summary.usage ? '开' : '关'}`,
        data: summary as unknown as Record<string, unknown>,
      };
    }

    default:
      return { ok: false, message: `unsupported tool: ${call.tool}` };
  }
}
