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

export async function searchContact(query: string): Promise<
  Array<{ id: string; name: string; phones: string[]; emails: string[] }>
> {
  if (Platform.OS === 'web') return [];
  const { status } = await Contacts.requestPermissionsAsync();
  if (status !== 'granted') return [];

  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Emails],
    name: query,
  });

  return data.slice(0, 10).map((contact) => ({
    id: contact.id ?? '',
    name: contact.name ?? '(未命名)',
    phones: (contact.phoneNumbers ?? []).map((phone) => phone.number ?? '').filter(Boolean),
    emails: (contact.emails ?? []).map((email) => email.email ?? '').filter(Boolean),
  }));
}
