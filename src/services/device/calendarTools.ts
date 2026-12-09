import * as Calendar from 'expo-calendar';
import * as Contacts from 'expo-contacts';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

const ALARM_SET_ACTION = 'android.intent.action.SET_ALARM';
const TIMER_SET_ACTION = 'android.intent.action.SET_TIMER';
const SHOW_ALARMS_ACTION = 'android.intent.action.SHOW_ALARMS';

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
  const { status } = await Calendar.requestCalendarPermissionsAsync();
  return status === 'granted';
}

async function defaultCalendarId(): Promise<string | null> {
  const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  // Prefer a calendar marked as default, else the first writable one.
  const writable = calendars.filter(
    (calendar) => calendar.allowsModifications && calendar.source?.name !== 'Birthdays',
  );
  const preferred = writable.find((calendar) => calendar.isPrimary) ?? writable[0];
  return preferred?.id ?? null;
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
  const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  const events: CalendarEventSummary[] = [];

  for (const calendar of calendars) {
    try {
      const found = await Calendar.getEventsAsync([calendar.id], start, end);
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
      await Calendar.updateEventAsync(input.eventId, base);
      return { ok: true, eventId: input.eventId };
    }
    const calendarId = await defaultCalendarId();
    if (!calendarId) return { ok: false, error: '设备上没有可写入的日历' };
    const eventId = await Calendar.createEventAsync(calendarId, base);
    return { ok: true, eventId };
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
    await Calendar.deleteEventAsync(input.eventId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '删除失败' };
  }
}

/**
 * Sets a system alarm or timer through Android's AlarmClock intent so it rings
 * through Do Not Disturb, unlike an in-app notification.
 */
export async function setAlarmOrTimer(input: {
  mode: 'alarm' | 'timer';
  hour?: number;
  minute?: number;
  durationSec?: number;
  label: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (Platform.OS !== 'android') {
    return { ok: false, error: '系统闹钟仅支持 Android' };
  }
  try {
    if (input.mode === 'alarm') {
      await IntentLauncher.startActivityAsync(ALARM_SET_ACTION, {
        extra: {
          'android.intent.extra.alarm.HOUR': input.hour ?? 7,
          'android.intent.extra.alarm.MINUTES': input.minute ?? 0,
          'android.intent.extra.alarm.MESSAGE': input.label,
          'android.intent.extra.alarm.SKIP_UI': true,
        },
      });
    } else {
      await IntentLauncher.startActivityAsync(TIMER_SET_ACTION, {
        extra: {
          'android.intent.extra.alarm.LENGTH': input.durationSec ?? 60,
          'android.intent.extra.alarm.MESSAGE': input.label,
          'android.intent.extra.alarm.SKIP_UI': true,
        },
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '设置闹钟失败' };
  }
}

export async function openAlarmList(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync(SHOW_ALARMS_ACTION);
  } catch {
    // Best effort.
  }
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
 * The previous version returned a bare array and collapsed three very different
 * outcomes into it: permission denied, no match, and a platform error all came
 * back as `[]`. The tool layer then told the model "没有匹配的联系人" in every
 * case — so after the user granted access the agent kept retrying and still
 * reported not finding anyone, because it was never told what actually failed.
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

  const toMatches = (
    data: Awaited<ReturnType<typeof Contacts.getContactsAsync>>['data'],
  ): ContactMatch[] =>
    data.slice(0, 10).map<ContactMatch>((contact) => ({
      id: contact.id ?? '',
      name: contact.name ?? '(未命名)',
      phones: (contact.phoneNumbers ?? [])
        .map((phone) => phone.number ?? '')
        .filter((number) => number.length > 0),
      emails: (contact.emails ?? [])
        .map((email) => email.email ?? '')
        .filter((email) => email.length > 0),
    }));

  try {
    const query = {
      fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Emails],
      name: trimmed,
    };

    let contacts = toMatches((await Contacts.getContactsAsync(query)).data);

    // A grant that landed moments ago can return an empty page while the
    // provider reindexes, so an empty first read is retried once before being
    // reported as "no such contact". The permission is already held here, so
    // the retry is cheap and cannot re-prompt the user.
    if (contacts.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      contacts = toMatches((await Contacts.getContactsAsync(query)).data);
    }

    return contacts.length > 0 ? { status: 'ok', contacts } : { status: 'empty' };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : '读取通讯录失败',
    };
  }
}
