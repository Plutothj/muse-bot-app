import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ExpoCalendarEvent } from 'expo-calendar';

import type { ImportantDate } from '@/src/api/memory';

/** Only these reviewed fields may leave the local calendar import flow. */
export type CalendarMemoryDraft = Omit<ImportantDate, 'calendar'> & {
  key: string;
  calendar: 'gregorian';
  /** JSON containing only stable IDs and occurrence identity, never the raw event. */
  sourceRef: string;
};

export type CalendarImportSourceRef = {
  version: 1;
  calendarId: string;
  eventId: string;
  /** A stable original start, or a series marker for an explicitly chosen yearly memory. */
  occurrence: string;
};

export type CalendarImportCalendar = { id: string; title: string; timeZone?: string };
export type CalendarImportRange = { startDate: string; endDate: string };
export type CalendarImportPlatform = 'ios' | 'android';
export type CalendarReadAccess = {
  status: 'granted' | 'denied' | 'blocked' | 'writeOnly' | 'unavailable';
  canAskAgain: boolean;
  message: string;
};

type ImportRecurrenceRule = NonNullable<ExpoCalendarEvent['recurrenceRule']>;
export type CalendarImportEvent = Pick<ExpoCalendarEvent, 'id' | 'startDate'> &
  Partial<Pick<ExpoCalendarEvent,
    'calendarId' | 'title' | 'timeZone' | 'allDay' | 'recurrenceRule' |
    'originalStartDate' | 'isDetached' | 'originalId' | 'instanceId' | 'status'
  >>;

export type CalendarImportRecurrence = {
  kind: 'once' | 'yearly' | 'unsupported';
  message: string;
};

export type CalendarImportPreviewItem = {
  id: string;
  calendarId: string;
  eventId: string;
  occurrence: string;
  calendarTitle: string;
  allDay: boolean;
  recurrence: CalendarImportRecurrence;
  warnings: string[];
  draft: CalendarMemoryDraft;
};

export type CalendarImportPreview = {
  status: 'ready' | 'limit';
  items: CalendarImportPreviewItem[];
  occurrenceCount: number;
  skippedCount: number;
  duplicateCount: number;
  limit: number;
};

export const CALENDAR_IMPORT_LIMIT = 300;
export const CALENDAR_IMPORT_PAGE_SIZE = 20;
export const CALENDAR_IMPORT_MAX_CALENDARS = 6;
export const CALENDAR_IMPORT_SOURCE_REF_LIMIT = 1000;
const DAY_MS = 86_400_000;

export function isCalendarImportDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  check.setUTCHours(0, 0, 0, 0);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function dateAtUtc(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!isCalendarImportDate(value) || !Number.isFinite(date.getTime())) throw new Error('日期格式应为有效的 YYYY-MM-DD');
  return date;
}

export function calendarImportTimeZone(value: string): string | null {
  try {
    if (!value.trim() || /^[+-]/.test(value)) return null;
    return new Intl.DateTimeFormat('en', { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function calendarImportDeviceTimeZone(): string {
  return calendarImportTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC';
}

function dateInZone(date: Date, timeZone: string): string {
  if (!Number.isFinite(date.getTime())) throw new Error('系统日历返回了无效日期');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  const value = `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  if (!isCalendarImportDate(value)) throw new Error('无法转换系统日历日期');
  return value;
}

export function calendarImportHorizon(now = new Date(), timeZone = calendarImportDeviceTimeZone()): CalendarImportRange {
  const startDate = dateInZone(now, timeZone);
  const [year, month, day] = startDate.split('-').map(Number);
  let endDate = `${String(year + 1).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // A February 29 start ends on February 28 in the following year.
  if (!isCalendarImportDate(endDate)) endDate = `${year + 1}-02-28`;
  return { startDate, endDate };
}

export function validateCalendarImportRange(range: CalendarImportRange, horizon?: CalendarImportRange): void {
  const start = dateAtUtc(range.startDate).getTime();
  const end = dateAtUtc(range.endDate).getTime();
  if (end <= start) throw new Error('结束日期必须晚于开始日期（结束当天不包含在内）');
  if (end - start > 366 * DAY_MS) throw new Error('每次最多预览未来一年的日历，请缩小范围');
  if (horizon && (range.startDate < horizon.startDate || range.endDate > horizon.endDate)) {
    throw new Error(`请选择 ${horizon.startDate} 至 ${horizon.endDate} 之间的未来日期`);
  }
}

/** Android all-day timestamps encode a UTC DATE, not an instant to shift into the user's zone. */
export function calendarEventLocalDate(input: {
  startDate: string | Date;
  allDay: boolean;
  platform: CalendarImportPlatform;
  timeZone: string;
}): string {
  const { startDate, allDay, platform, timeZone } = input;
  if (typeof startDate === 'string') {
    if (isCalendarImportDate(startDate)) return startDate;
    if (!isCalendarImportDate(startDate.slice(0, 10))) throw new Error('系统日历返回了无效日期');
    // Some iOS sources provide a floating all-day wall date without an offset.
    if (allDay && /^\d{4}-\d{2}-\d{2}T00:00(?::00(?:\.0+)?)?$/.test(startDate)) {
      const date = startDate.slice(0, 10);
      if (isCalendarImportDate(date)) return date;
    }
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(startDate)) throw new Error('日历时间缺少时区偏移，无法安全转换');
  }
  const date = startDate instanceof Date ? startDate : new Date(startDate);
  if (!Number.isFinite(date.getTime())) throw new Error('系统日历返回了无效日期');
  return allDay && platform === 'android' ? date.toISOString().slice(0, 10) : dateInZone(date, timeZone);
}

function hasValues(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null;
}

/** Only a representable, unbounded, once-per-year fixed date is eligible for yearly saving. */
export function assessCalendarImportRecurrence(input: {
  recurrenceRule?: ImportRecurrenceRule | null;
  date: string;
  platform: CalendarImportPlatform;
  isDetached?: boolean;
  originalId?: string;
}): CalendarImportRecurrence {
  const unsupported = (message: string): CalendarImportRecurrence => ({ kind: 'unsupported', message: `${message}；可核对后仅保存本次日期` });
  if (input.isDetached || input.originalId) return unsupported('这是重复日程的已修改实例');
  const rule = input.recurrenceRule;
  if (!rule) return { kind: 'once', message: '系统未提供重复规则，默认仅保存这一次；不会根据标题推断生日' };
  if (input.platform === 'android') {
    // Expo Calendar 58's Android mapper drops BYMONTH/BYDAY/etc. A yearly frequency is insufficient evidence.
    return unsupported('Android 日历接口未完整提供重复规则，无法确认是否每年同日');
  }
  if (rule.frequency !== 'yearly' || (rule.interval ?? 1) !== 1) return unsupported('此重复频率无法表示为每年同日');
  if (hasValues(rule.endDate) || hasValues(rule.occurrence)) return unsupported('此重复规则有截止日期或次数限制');
  for (const field of ['daysOfTheWeek', 'weeksOfTheYear', 'daysOfTheYear', 'setPositions'] as const) {
    if (hasValues(rule[field])) return unsupported('此重复规则包含星期、周次或位置条件');
  }
  const [, month, day] = input.date.split('-').map(Number);
  if (rule.monthsOfTheYear?.length && (rule.monthsOfTheYear.length !== 1 || rule.monthsOfTheYear[0] !== month)) {
    return unsupported('此规则包含多个或不匹配的月份');
  }
  if (rule.daysOfTheMonth?.length && (rule.daysOfTheMonth.length !== 1 || rule.daysOfTheMonth[0] !== day)) {
    return unsupported('此规则包含多个、倒数或不匹配的日期');
  }
  const supportedFields = new Set(['frequency', 'interval', 'endDate', 'occurrence', 'daysOfTheWeek', 'daysOfTheMonth', 'monthsOfTheYear', 'weeksOfTheYear', 'daysOfTheYear', 'setPositions']);
  if (Object.entries(rule).some(([key, value]) => !supportedFields.has(key) && hasValues(value))) {
    return unsupported('此规则包含尚未支持的条件');
  }
  return { kind: 'yearly', message: '系统提供了每年同月同日规则；需由你明确选择「每年」后才保存为年度日期' };
}

function serializeCalendarMemorySource(source: CalendarImportSourceRef): string {
  // Fixed field order and JSON escaping preserve native IDs exactly, including Unicode and delimiters.
  return JSON.stringify({ version: source.version, calendarId: source.calendarId, eventId: source.eventId, occurrence: source.occurrence });
}

export function calendarMemorySourceKey(source: CalendarImportSourceRef): string {
  // 76 characters regardless of native ID length, safely below the backend's 200-character factKey cap.
  return `calendar:v1:${bytesToHex(sha256(utf8ToBytes(serializeCalendarMemorySource(source))))}`;
}

function sourceFor(item: Pick<CalendarImportPreviewItem, 'calendarId' | 'eventId' | 'occurrence'>, repeat: CalendarMemoryDraft['repeat']): CalendarImportSourceRef {
  return { version: 1, calendarId: item.calendarId, eventId: item.eventId, occurrence: repeat === 'yearly' ? 'series:yearly' : item.occurrence };
}

export function calendarMemorySourceRefIssue(
  item: Pick<CalendarImportPreviewItem, 'calendarId' | 'eventId' | 'occurrence'>,
  repeat: CalendarMemoryDraft['repeat'],
): string | null {
  // Match the backend's trimmed serialized-string length, not raw ID length or UTF-8 byte size.
  const sourceRef = serializeCalendarMemorySource(sourceFor(item, repeat));
  return sourceRef.trim().length > CALENDAR_IMPORT_SOURCE_REF_LIMIT
    ? `日历来源标识超过 ${CALENDAR_IMPORT_SOURCE_REF_LIMIT} 字符，无法保存。请取消这项并手动添加日期；不会截断来源信息。`
    : null;
}

function makeDraft(item: Pick<CalendarImportPreviewItem, 'calendarId' | 'eventId' | 'occurrence'>, fields: Omit<CalendarMemoryDraft, 'key' | 'sourceRef'>): CalendarMemoryDraft {
  const source = sourceFor(item, fields.repeat);
  return { ...fields, key: calendarMemorySourceKey(source), sourceRef: serializeCalendarMemorySource(source) };
}

function occurrenceIdentity(event: CalendarImportEvent, date: string, platform: CalendarImportPlatform, timeZone: string): string {
  // originalStartDate is the occurrence's original start on iOS, even for a moved exception.
  const original = event.originalStartDate ?? event.startDate;
  if (event.allDay) return `date:${calendarEventLocalDate({ startDate: original, allDay: true, platform, timeZone })}`;
  if (typeof original === 'string' && isCalendarImportDate(original)) return `date:${original}`;
  const instant = original instanceof Date ? original : new Date(original);
  if (!Number.isFinite(instant.getTime())) throw new Error(`无法识别 ${date} 的原始 occurrence`);
  return `time:${instant.toISOString()}`;
}

export function buildCalendarImportPreview(input: {
  events: readonly CalendarImportEvent[];
  calendars: readonly CalendarImportCalendar[];
  range: CalendarImportRange;
  platform: CalendarImportPlatform;
  deviceTimeZone: string;
}): CalendarImportPreview {
  validateCalendarImportRange(input.range);
  const calendars = new Map(input.calendars.map((calendar) => [calendar.id, calendar]));
  const seen = new Set<string>();
  const items: CalendarImportPreviewItem[] = [];
  let skippedCount = 0;
  let duplicateCount = 0;
  for (const event of input.events) {
    if (event.status === 'canceled') continue;
    const calendar = calendars.get(event.calendarId ?? '');
    if (!calendar || !event.id) { skippedCount += 1; continue; }
    try {
      const warnings: string[] = [];
      const eventZone = calendarImportTimeZone(event.timeZone ?? '');
      const calendarZone = calendarImportTimeZone(calendar.timeZone ?? '');
      // An Android all-day event's UTC zone is a storage convention; use the local calendar zone for memories.
      const useLocalAllDayZone = Boolean(event.allDay) && input.platform === 'android' && (!eventZone || eventZone === 'UTC' || eventZone === 'Etc/UTC');
      const timeZone = (useLocalAllDayZone ? calendarZone : eventZone ?? calendarZone) ?? calendarImportTimeZone(input.deviceTimeZone) ?? 'UTC';
      if (!eventZone || useLocalAllDayZone) warnings.push(`日期按全天/本地规则处理，记忆时区使用 ${timeZone}，请核对`);
      const date = calendarEventLocalDate({ startDate: event.startDate, allDay: Boolean(event.allDay), platform: input.platform, timeZone });
      if (date < input.range.startDate || date >= input.range.endDate) continue;
      const occurrence = occurrenceIdentity(event, date, input.platform, timeZone);
      const identity = { calendarId: calendar.id, eventId: event.id, occurrence };
      const id = calendarMemorySourceKey(sourceFor(identity, 'once'));
      if (seen.has(id)) { duplicateCount += 1; continue; }
      seen.add(id);
      const recurrence = assessCalendarImportRecurrence({ recurrenceRule: event.recurrenceRule, date, platform: input.platform, isDetached: event.isDetached, originalId: event.originalId });
      const title = event.title?.trim() || '未命名日程';
      if (!event.title?.trim()) warnings.push('系统事件没有标题，请补充可辨认的名称');
      items.push({
        ...identity, id, calendarTitle: calendar.title, allDay: Boolean(event.allDay), recurrence, warnings,
        draft: makeDraft(identity, { title, person: '', date, calendar: 'gregorian', repeat: 'once', timeZone, remind: false }),
      });
      if (items.length > CALENDAR_IMPORT_LIMIT) {
        return { status: 'limit', items: [], occurrenceCount: items.length, skippedCount, duplicateCount, limit: CALENDAR_IMPORT_LIMIT };
      }
    } catch {
      skippedCount += 1;
    }
  }
  items.sort((left, right) => left.draft.date.localeCompare(right.draft.date) || left.id.localeCompare(right.id));
  return { status: 'ready', items, occurrenceCount: items.length, skippedCount, duplicateCount, limit: CALENDAR_IMPORT_LIMIT };
}

/** Rebuild identities from local source metadata, validating every explicitly selected item. */
export function prepareCalendarMemoryImport(items: readonly CalendarImportPreviewItem[]): CalendarMemoryDraft[] {
  if (!items.length) throw new Error('请先逐条核对并勾选要保存的日期');
  if (items.length > CALENDAR_IMPORT_LIMIT) throw new Error(`每次最多保存 ${CALENDAR_IMPORT_LIMIT} 项`);
  const keys = new Set<string>();
  const series = new Map<string, { yearly: boolean; count: number }>();
  return items.map((item, index) => {
    const value = item.draft;
    const title = value.title.trim();
    const person = value.person.trim();
    const timeZone = calendarImportTimeZone(value.timeZone);
    if (!title || title.length > 200) throw new Error(`第 ${index + 1} 项：标题需为 1–200 字`);
    if (person.length > 120) throw new Error(`第 ${index + 1} 项：人物名称最多 120 字`);
    if (!isCalendarImportDate(value.date)) throw new Error(`第 ${index + 1} 项：请填写有效的公历 YYYY-MM-DD 日期`);
    if (!timeZone) throw new Error(`第 ${index + 1} 项：请填写有效的 IANA 时区，如 Asia/Shanghai`);
    if (value.calendar !== 'gregorian' || !['once', 'yearly'].includes(value.repeat) || typeof value.remind !== 'boolean') {
      throw new Error(`第 ${index + 1} 项：日期、重复或提醒格式无效`);
    }
    if (value.repeat === 'yearly' && item.recurrence.kind !== 'yearly') throw new Error(`第 ${index + 1} 项：系统重复规则不受支持，请仅保存本次日期`);
    if (!item.calendarId || !item.eventId || !item.occurrence) throw new Error('缺少稳定日历来源，请重新预览');
    const sourceRefIssue = calendarMemorySourceRefIssue(item, value.repeat);
    if (sourceRefIssue) throw new Error(`第 ${index + 1} 项：${sourceRefIssue}`);
    const seriesKey = JSON.stringify([item.calendarId, item.eventId]);
    const previous = series.get(seriesKey);
    if (previous && (previous.yearly || value.repeat === 'yearly')) throw new Error('同一系列已选择年度保存，请取消该系列其他 occurrence，避免重复周年');
    series.set(seriesKey, { yearly: value.repeat === 'yearly', count: (previous?.count ?? 0) + 1 });
    const draft = makeDraft(item, { title, person, date: value.date, calendar: 'gregorian', repeat: value.repeat, timeZone, remind: value.remind });
    if (keys.has(draft.key)) throw new Error('同一日历 occurrence 被重复勾选，请重新预览');
    keys.add(draft.key);
    return draft;
  });
}

export function classifyCalendarReadAccess(input: {
  platform: 'ios' | 'android' | 'unsupported';
  readGranted: boolean;
  writeGranted?: boolean;
  canAskAgain?: boolean;
}): CalendarReadAccess {
  const canAskAgain = input.canAskAgain !== false;
  if (input.platform === 'unsupported') return { status: 'unavailable', canAskAgain: false, message: '日历导入仅支持 Android / iOS 设备；网页预览无法读取系统日历' };
  if (input.readGranted) return { status: 'granted', canAskAgain, message: '已获得读取权限；仅在本地预览你选择的日历' };
  if (input.writeGranted) return {
    status: 'writeOnly', canAskAgain,
    message: input.platform === 'ios' ? 'iOS 当前仅允许添加事件，不能读取日历。请在系统设置中将日历权限改为「完全访问」后重新检查。' : 'Android 当前仅有写入权限，尚未允许读取日历。请单独授予「读取日历」权限。',
  };
  return canAskAgain
    ? { status: 'denied', canAskAgain: true, message: '尚未允许读取日历。可以再次申请，也可以取消并手动添加重要日期。' }
    : { status: 'blocked', canAskAgain: false, message: '系统未允许读取日历，且不会再次显示授权弹窗。请前往 Muse 的系统权限设置开启后重新检查。' };
}

async function getNativeModules() {
  const native = await import('react-native');
  if (native.Platform.OS !== 'ios' && native.Platform.OS !== 'android') return { native, calendar: null };
  return { native, calendar: await import('expo-calendar') };
}

/** Inspection is read-only; mounting this service or sheet never requests OS permission. */
export async function inspectCalendarImportReadAccess(): Promise<CalendarReadAccess> {
  const { native, calendar } = await getNativeModules();
  if (!calendar) return classifyCalendarReadAccess({ platform: 'unsupported', readGranted: false });
  if (native.Platform.OS === 'android') {
    const readGranted = await native.PermissionsAndroid.check(native.PermissionsAndroid.PERMISSIONS.READ_CALENDAR);
    const writeGranted = readGranted ? false : await native.PermissionsAndroid.check(native.PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR);
    return classifyCalendarReadAccess({ platform: 'android', readGranted, writeGranted });
  }
  const read = await calendar.getCalendarPermissions(false);
  const write = read.status === 'granted' ? null : await calendar.getCalendarPermissions(true);
  return classifyCalendarReadAccess({ platform: 'ios', readGranted: read.status === 'granted', writeGranted: write?.status === 'granted', canAskAgain: read.canAskAgain });
}

/** Call only from the user's acknowledgement of the in-app permission explanation. */
export async function requestCalendarImportReadAccess(consent: { primerAccepted: true }): Promise<CalendarReadAccess> {
  if (consent.primerAccepted !== true) throw new Error('请先阅读日历导入说明');
  const { native, calendar } = await getNativeModules();
  if (!calendar) return classifyCalendarReadAccess({ platform: 'unsupported', readGranted: false });
  if (native.Platform.OS === 'android') {
    // Expo Calendar's combined permission method requests WRITE too; this flow needs only READ.
    const permission = native.PermissionsAndroid.PERMISSIONS.READ_CALENDAR;
    if (await native.PermissionsAndroid.check(permission)) return classifyCalendarReadAccess({ platform: 'android', readGranted: true });
    const result = await native.PermissionsAndroid.request(permission);
    return classifyCalendarReadAccess({
      platform: 'android', readGranted: result === native.PermissionsAndroid.RESULTS.GRANTED,
      writeGranted: await native.PermissionsAndroid.check(native.PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR),
      canAskAgain: result !== native.PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
    });
  }
  // iOS calls the read-capable grant “Full Access”; no write methods are used by this service.
  const permission = await calendar.requestCalendarPermissions(false);
  const write = permission.status === 'granted' ? null : await calendar.getCalendarPermissions(true);
  return classifyCalendarReadAccess({ platform: 'ios', readGranted: permission.status === 'granted', writeGranted: write?.status === 'granted', canAskAgain: permission.canAskAgain });
}

export async function listCalendarsForMemoryImport(): Promise<CalendarImportCalendar[]> {
  const access = await inspectCalendarImportReadAccess();
  if (access.status !== 'granted') throw new Error(access.message);
  const { calendar } = await getNativeModules();
  if (!calendar) throw new Error('当前设备无法读取系统日历');
  const calendars = await calendar.getCalendars(calendar.EntityTypes.EVENT);
  // Read-only and subscribed calendars are valid sources; no account or owner details are retained.
  return calendars.filter((item) => Boolean(item.id)).map((item) => ({ id: item.id, title: item.title || '未命名日历', timeZone: item.timeZone }));
}

/** Small date windows bound work. A limit result intentionally returns no partial selection. */
export async function collectCalendarImportPreview(input: {
  calendars: readonly CalendarImportCalendar[];
  range: CalendarImportRange;
  platform: CalendarImportPlatform;
  deviceTimeZone: string;
  readEvents: (start: Date, end: Date) => Promise<CalendarImportEvent[]>;
  isCancelled?: () => boolean;
}): Promise<CalendarImportPreview> {
  validateCalendarImportRange(input.range);
  if (!input.calendars.length || input.calendars.length > CALENDAR_IMPORT_MAX_CALENDARS) throw new Error(`请选择 1–${CALENDAR_IMPORT_MAX_CALENDARS} 个日历`);
  const items = new Map<string, CalendarImportPreviewItem>();
  let duplicateCount = 0;
  let skippedCount = 0;
  const start = dateAtUtc(input.range.startDate).getTime();
  const end = dateAtUtc(input.range.endDate).getTime();
  for (let cursor = start; cursor < end; cursor += 28 * DAY_MS) {
    if (input.isCancelled?.()) throw new Error('已取消日历预览');
    // UTC +/- 24h includes dates in all IANA zones and Android's UTC all-day representation.
    // Filtering by the event's actual local date happens after reading; overlaps are deduplicated.
    const batch = await input.readEvents(new Date(cursor - DAY_MS), new Date(Math.min(end, cursor + 28 * DAY_MS) + DAY_MS));
    if (input.isCancelled?.()) throw new Error('已取消日历预览');
    const preview = buildCalendarImportPreview({ ...input, events: batch });
    skippedCount += preview.skippedCount;
    duplicateCount += preview.duplicateCount;
    if (preview.status === 'limit') return { ...preview, items: [], occurrenceCount: Math.max(items.size, preview.occurrenceCount), skippedCount, duplicateCount };
    for (const item of preview.items) {
      if (items.has(item.id)) duplicateCount += 1;
      else items.set(item.id, item);
      if (items.size > CALENDAR_IMPORT_LIMIT) return { status: 'limit', items: [], occurrenceCount: items.size, skippedCount, duplicateCount, limit: CALENDAR_IMPORT_LIMIT };
    }
  }
  const sorted = [...items.values()].sort((left, right) => left.draft.date.localeCompare(right.draft.date) || left.id.localeCompare(right.id));
  return { status: 'ready', items: sorted, occurrenceCount: sorted.length, skippedCount, duplicateCount, limit: CALENDAR_IMPORT_LIMIT };
}

export async function readCalendarMemoryPreview(input: {
  calendars: readonly CalendarImportCalendar[];
  range: CalendarImportRange;
  isCancelled?: () => boolean;
}): Promise<CalendarImportPreview> {
  validateCalendarImportRange(input.range, calendarImportHorizon());
  const access = await inspectCalendarImportReadAccess();
  if (access.status !== 'granted') throw new Error(access.message);
  const { native, calendar } = await getNativeModules();
  if (!calendar || (native.Platform.OS !== 'ios' && native.Platform.OS !== 'android')) throw new Error('当前设备无法读取系统日历');
  const ids = input.calendars.map((item) => item.id);
  return collectCalendarImportPreview({
    ...input, platform: native.Platform.OS, deviceTimeZone: calendarImportDeviceTimeZone(),
    readEvents: (start, end) => calendar.listEvents(ids, start, end),
  });
}
