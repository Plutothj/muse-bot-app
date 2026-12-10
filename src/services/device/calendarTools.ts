import * as Calendar from 'expo-calendar';
import * as Contacts from 'expo-contacts';
import { createMMKV } from 'react-native-mmkv';
import { Platform } from 'react-native';

import {
  getNextNativeAlarm,
  openNativeAlarmClock,
  setNativeAlarm,
  setNativeTimer,
} from './nativeAgent';

const alarmStorage = createMMKV({ id: 'muse-alarms' });
const RECENT_ALARMS_KEY = 'recent_alarms';

type StoredAlarmEntry = {
  mode: 'alarm' | 'timer';
  hour?: number;
  minute?: number;
  durationSec?: number;
  label: string;
  createdAt: string;
};

function recordLocalAlarm(entry: StoredAlarmEntry): void {
  try {
    const raw = alarmStorage.getString(RECENT_ALARMS_KEY);
    const list = raw ? (JSON.parse(raw) as StoredAlarmEntry[]) : [];
    const next = [entry, ...(Array.isArray(list) ? list : [])].slice(0, 12);
    alarmStorage.set(RECENT_ALARMS_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal.
  }
}

function readLocalAlarms(): StoredAlarmEntry[] {
  try {
    const raw = alarmStorage.getString(RECENT_ALARMS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as StoredAlarmEntry[]) : [];
  } catch {
    return [];
  }
}

export type CalendarEventSummary = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  calendarName: string;
  allDay: boolean;
};

async function ensureCalendarPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const { status } = await Calendar.requestCalendarPermissions();
  return status === 'granted';
}

async function defaultCalendar(): Promise<Calendar.ExpoCalendar | null> {
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  const writable = calendars.filter(
    (calendar) => calendar.allowsModifications && calendar.source?.name !== 'Birthdays',
  );
  return writable.find((calendar) => calendar.isPrimary) ?? writable[0] ?? null;
}

export async function calendarListEvents(input: {
  startDateIso: string;
  endDateIso: string;
}): Promise<CalendarEventSummary[]> {
  if (!(await ensureCalendarPermission())) {
    return [];
  }
  const start = new Date(input.startDateIso);
  const end = new Date(input.endDateIso);
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  const events: CalendarEventSummary[] = [];

  for (const calendar of calendars) {
    try {
      const found = await calendar.listEvents(start, end);
      for (const event of found) {
        events.push({
          id: event.id,
          title: event.title ?? '(无标题)',
          startDate: String(event.startDate),
          endDate: String(event.endDate),
          calendarName: calendar.title ?? '',
          allDay: Boolean(event.allDay),
        });
      }
    } catch {
      // A calendar may be unreadable; keep the rest.
    }
  }

  return events.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
}

/** Detects overlapping events so the agent can flag scheduling conflicts. */
export function findConflicts(events: CalendarEventSummary[]): Array<[CalendarEventSummary, CalendarEventSummary]> {
  const conflicts: Array<[CalendarEventSummary, CalendarEventSummary]> = [];
  for (let i = 0; i < events.length; i += 1) {
    for (let j = i + 1; j < events.length; j += 1) {
      const a = events[i];
      const b = events[j];
      if (new Date(a.startDate) < new Date(b.endDate) && new Date(b.startDate) < new Date(a.endDate)) {
        conflicts.push([a, b]);
      }
    }
  }
  return conflicts;
}

export async function calendarUpsertEvent(input: {
  eventId?: string;
  title: string;
  startDateIso: string;
  endDateIso: string;
  location?: string;
  notes?: string;
  /** e.g. [-120, -30] for 2 hours and 30 minutes before. */
  alarmOffsetsMinutes?: number[];
}): Promise<{ ok: boolean; eventId?: string; error?: string }> {
  if (!(await ensureCalendarPermission())) {
    return { ok: false, error: '日历权限未授权' };
  }

  const alarms = (input.alarmOffsetsMinutes ?? []).map((offset) => ({ relativeOffset: offset }));
  const base = {
    title: input.title,
    startDate: new Date(input.startDateIso),
    endDate: new Date(input.endDateIso),
    location: input.location,
    notes: input.notes,
    alarms,
  };

  try {
    if (input.eventId) {
      const existing = await Calendar.ExpoCalendarEvent.get(input.eventId);
      await existing.update(base);
      return { ok: true, eventId: input.eventId };
    }
    const calendar = await defaultCalendar();
    if (!calendar) return { ok: false, error: '设备上没有可写入的日历' };
    const created = await calendar.createEvent(base);
    return { ok: true, eventId: created.id };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '日历写入失败' };
  }
}

export async function calendarDeleteEvent(input: {
  eventId: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!(await ensureCalendarPermission())) {
    return { ok: false, error: '日历权限未授权' };
  }
  try {
    const existing = await Calendar.ExpoCalendarEvent.get(input.eventId);
    await existing.delete();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '删除失败' };
  }
}

/**
 * Sets a system alarm or timer through Android's AlarmClock intent via our
 * native Kotlin helper (never blocks on `startActivityForResult`).
 */
export async function setAlarmOrTimer(input: {
  mode: 'alarm' | 'timer';
  hour?: number;
  minute?: number;
  durationSec?: number;
  label: string;
  skipUi?: boolean;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  if (Platform.OS !== 'android') {
    return { ok: false, error: '系统闹钟仅支持 Android' };
  }
  const label = input.label?.trim() || 'Muse 提醒';
  const skipUi = input.skipUi ?? true;
  if (input.mode === 'timer') {
    const durationSec = Math.max(1, Math.round(Number(input.durationSec ?? 60)));
    const res = await setNativeTimer(durationSec, label, skipUi);
    if (res.ok) {
      recordLocalAlarm({
        mode: 'timer',
        durationSec,
        label,
        createdAt: new Date().toISOString(),
      });
    }
    return { ok: res.ok, message: res.message, error: res.ok ? undefined : res.message };
  }

  const hour = Math.min(23, Math.max(0, Math.round(Number(input.hour ?? 7))));
  const minute = Math.min(59, Math.max(0, Math.round(Number(input.minute ?? 0))));
  const res = await setNativeAlarm(hour, minute, label, skipUi);
  if (res.ok) {
    recordLocalAlarm({
      mode: 'alarm',
      hour,
      minute,
      label,
      createdAt: new Date().toISOString(),
    });
  }
  return { ok: res.ok, message: res.message, error: res.ok ? undefined : res.message };
}

export async function getAlarmsSummary(): Promise<{
  ok: boolean;
  message: string;
  data: Record<string, unknown>;
}> {
  if (Platform.OS !== 'android') {
    return { ok: false, message: '系统闹钟查询仅支持 Android', data: {} };
  }
  const next = await getNextNativeAlarm();
  const recent = readLocalAlarms();
  const lines: string[] = [];

  if (next.ok && next.hasAlarm && next.triggerTimeIso) {
    const dt = new Date(next.triggerTimeIso);
    const localLabel = Number.isNaN(dt.getTime())
      ? next.triggerTimeIso
      : dt.toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
    lines.push(`下一次系统闹钟：${localLabel}${next.sourcePackage ? `（来源 ${next.sourcePackage}）` : ''}`);
  } else if (next.ok) {
    lines.push('当前系统未排期即将响铃的闹钟');
  } else {
    lines.push(next.message ?? '未能读取系统下一次闹钟');
  }

  if (recent.length > 0) {
    const recentDesc = recent
      .slice(0, 5)
      .map((item) =>
        item.mode === 'timer'
          ? `倒计时 ${item.durationSec ?? 60}秒（${item.label}）`
          : `${String(item.hour ?? 0).padStart(2, '0')}:${String(item.minute ?? 0).padStart(2, '0')}（${item.label}）`,
      )
      .join('、');
    lines.push(`Muse 最近设置记录：${recentDesc}`);
  }
  lines.push('注：Android 系统安全限制仅向第三方暴露最近一次即将触发的系统闹钟，完整历史闹钟清单需在系统时钟 App 内查看。');

  return {
    ok: next.ok,
    message: lines.join('\n'),
    data: { nextAlarm: next, recentMuseAlarms: recent },
  };
}

export async function openAlarmList(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await openNativeAlarmClock().catch(() => undefined);
}

export type ContactMatch = {
  id: string;
  name: string;
  phones: string[];
  emails: string[];
};

export type ContactSearchResult =
  | { status: 'ok'; contacts: ContactMatch[] }
  /** The user has not granted the contacts permission. */
  | { status: 'denied' }
  /** Permission is fine but the platform returned nothing for this query. */
  | { status: 'empty' }
  | { status: 'error'; message: string };

/**
 * Contact lookup for the `device.search_contact` tool.
 *
 * Two generations of bugs live here, both invisible to the user because the
 * failure was silent:
 *
 *  - `Contacts.getContactsAsync` is a legacy shim in expo-contacts 58; its own
 *    JSDoc says "This method will throw in runtime". Every lookup threw, the
 *    catch swallowed it, and the tool reported "no such contact" — even with
 *    the permission granted. Now uses `Contact.getAllDetails`, the current API.
 *  - Permission denied, no match and a platform error all returned `[]`, so the
 *    agent was told 没有匹配的联系人 in every case and kept retrying. The result
 *    is now discriminated so the dispatcher can name the actual cause.
 */
export async function searchContact(query: string): Promise<ContactSearchResult> {
  if (Platform.OS === 'web') {
    return { status: 'error', message: 'Web 预览无法读取通讯录' };
  }

  const trimmed = query.trim();
  if (!trimmed) return { status: 'error', message: '缺少要查询的联系人姓名' };

  let permission: { status: string };
  try {
    permission = await Contacts.requestPermissionsAsync();
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : '无法请求通讯录权限',
    };
  }
  if (permission.status !== 'granted') return { status: 'denied' };

  // `ContactField` is an enum, not a string union, so the field list references
  // its members. `getAllDetails` is generically typed on the tuple the caller
  // passes, so the mapping is done inline per element instead of through a
  // shared converter — that was the only way to satisfy the conditional type.
  const fields = [
    Contacts.ContactField.FULL_NAME,
    Contacts.ContactField.PHONES,
    Contacts.ContactField.EMAILS,
  ] as const;
  const options = { name: trimmed, limit: 10 };

  const readMatches = async (): Promise<ContactMatch[]> => {
    const rows = await Contacts.Contact.getAllDetails(fields, options);
    return rows.slice(0, 10).map((contact) => {
      const record = contact as unknown as {
        id?: string;
        fullName?: string | null;
        phones?: Array<{ number?: string | null }> | null;
        emails?: Array<{ email?: string | null }> | null;
      };
      return {
        id: record.id ?? '',
        name: record.fullName ?? '(未命名)',
        phones: (record.phones ?? [])
          .map((phone) => phone.number ?? '')
          .filter((number) => number.length > 0),
        emails: (record.emails ?? [])
          .map((email) => email.email ?? '')
          .filter((email) => email.length > 0),
      };
    });
  };

  try {
    let contacts = await readMatches();

    // A grant that landed moments ago can return an empty page while the
    // provider reindexes, so an empty first read is retried once before being
    // reported as "no such contact". The permission is already held here, so
    // the retry is cheap and cannot re-prompt the user.
    if (contacts.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      contacts = await readMatches();
    }

    return contacts.length > 0 ? { status: 'ok', contacts } : { status: 'empty' };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : '读取通讯录失败',
    };
  }
}
