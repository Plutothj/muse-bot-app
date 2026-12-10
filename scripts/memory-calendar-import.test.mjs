import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  CALENDAR_IMPORT_LIMIT,
  assessCalendarImportRecurrence,
  buildCalendarImportPreview,
  calendarEventLocalDate,
  calendarImportHorizon,
  calendarImportTimeZone,
  calendarMemorySourceKey,
  calendarMemorySourceRefIssue,
  classifyCalendarReadAccess,
  collectCalendarImportPreview,
  isCalendarImportDate,
  prepareCalendarMemoryImport,
  validateCalendarImportRange,
} from '../src/services/memoryCalendarImport.ts';

const calendars = [{ id: 'cal:a', title: '私人日历', timeZone: 'Asia/Shanghai' }];
const range = { startDate: '2026-12-01', endDate: '2027-12-01' };
const event = (patch = {}) => ({
  id: 'event:a', calendarId: 'cal:a', title: '家庭聚餐', startDate: '2026-12-10T02:00:00.000Z',
  timeZone: 'Asia/Shanghai', allDay: false, recurrenceRule: null, ...patch,
});
const preview = (events, patch = {}) => buildCalendarImportPreview({
  events, calendars, range, platform: 'ios', deviceTimeZone: 'Asia/Shanghai', ...patch,
});
const annualRule = { frequency: 'yearly', interval: 1 };

// Permission classification is testable without importing React Native or loading an Expo module.
test('read access distinguishes iOS/Android writeOnly, denial, blocked and web', () => {
  for (const platform of ['ios', 'android']) {
    assert.equal(classifyCalendarReadAccess({ platform, readGranted: true, writeGranted: false }).status, 'granted');
    const writeOnly = classifyCalendarReadAccess({ platform, readGranted: false, writeGranted: true, canAskAgain: false });
    assert.equal(writeOnly.status, 'writeOnly');
    assert.equal(writeOnly.canAskAgain, false);
    assert.match(writeOnly.message, platform === 'ios' ? /完全访问/ : /读取日历/);
    assert.equal(classifyCalendarReadAccess({ platform, readGranted: false, canAskAgain: true }).status, 'denied');
    assert.equal(classifyCalendarReadAccess({ platform, readGranted: false, canAskAgain: false }).status, 'blocked');
  }
  assert.equal(classifyCalendarReadAccess({ platform: 'unsupported', readGranted: false }).status, 'unavailable');
});

test('strict Gregorian dates, future-year bounds and leap-year horizon', () => {
  for (const value of ['2024-02-29', '2026-12-10', '2000-02-29']) assert.equal(isCalendarImportDate(value), true);
  for (const value of ['2026-02-29', '2026-02-30', '2026-2-10', '2026-13-01', '0000-01-01', '2026-01-00', '1900-02-29']) {
    assert.equal(isCalendarImportDate(value), false, value);
  }
  assert.deepEqual(calendarImportHorizon(new Date('2024-02-29T12:00:00Z'), 'UTC'), { startDate: '2024-02-29', endDate: '2025-02-28' });
  assert.deepEqual(calendarImportHorizon(new Date('2026-12-09T20:00:00Z'), 'Asia/Shanghai'), { startDate: '2026-12-10', endDate: '2027-12-10' });
  assert.throws(() => validateCalendarImportRange({ startDate: '2026-12-01', endDate: '2026-12-01' }), /结束日期/);
  assert.throws(() => validateCalendarImportRange({ startDate: '2026-12-01', endDate: '2028-12-01' }), /最多/);
  assert.throws(() => validateCalendarImportRange(range, { startDate: '2026-12-10', endDate: '2027-12-10' }), /未来日期/);
  assert.equal(calendarImportTimeZone('Asia/Shanghai'), 'Asia/Shanghai');
  assert.equal(calendarImportTimeZone('Europe/Paris'), 'Europe/Paris');
  assert.equal(calendarImportTimeZone('+08:00'), null);
  assert.equal(calendarImportTimeZone('Unknown/Zone'), null);
});

test('Android all-day UTC dates never shift to the previous day in western zones', () => {
  for (const startDate of ['2026-12-10T00:00:00.000Z', new Date('2026-12-10T00:00:00Z'), '2026-12-10', '2026-12-10T00:00:00']) {
    assert.equal(calendarEventLocalDate({ startDate, allDay: true, platform: 'android', timeZone: 'America/Los_Angeles' }), '2026-12-10');
  }
  assert.equal(calendarEventLocalDate({ startDate: '2026-12-10T08:00:00+08:00', allDay: true, platform: 'android', timeZone: 'America/Los_Angeles' }), '2026-12-10');
});

test('iOS all-day local midnight, date-only, floating dates and Date values retain calendar day', () => {
  for (const startDate of ['2026-12-09T16:00:00.000Z', '2026-12-10T00:00:00+08:00', new Date('2026-12-09T16:00:00Z'), '2026-12-10', '2026-12-10T00:00:00']) {
    assert.equal(calendarEventLocalDate({ startDate, allDay: true, platform: 'ios', timeZone: 'Asia/Shanghai' }), '2026-12-10');
  }
  assert.equal(calendarEventLocalDate({ startDate: '2026-12-10T08:00:00Z', allDay: true, platform: 'ios', timeZone: 'America/Los_Angeles' }), '2026-12-10');
});

test('timed events use their IANA zone across year and DST boundaries', () => {
  assert.equal(calendarEventLocalDate({ startDate: '2026-12-31T16:30:00Z', allDay: false, platform: 'ios', timeZone: 'Asia/Shanghai' }), '2027-01-01');
  assert.equal(calendarEventLocalDate({ startDate: '2026-03-08T09:30:00Z', allDay: false, platform: 'android', timeZone: 'America/Los_Angeles' }), '2026-03-08');
  assert.equal(calendarEventLocalDate({ startDate: '2026-03-08T10:30:00Z', allDay: false, platform: 'android', timeZone: 'America/Los_Angeles' }), '2026-03-08');
  assert.throws(() => calendarEventLocalDate({ startDate: 'not-a-date', allDay: false, platform: 'ios', timeZone: 'UTC' }));
  assert.throws(() => calendarEventLocalDate({ startDate: '2026-02-30T00:00:00Z', allDay: false, platform: 'ios', timeZone: 'UTC' }), /无效日期/);
  assert.throws(() => calendarEventLocalDate({ startDate: '2026-12-10T10:00:00', allDay: false, platform: 'ios', timeZone: 'UTC' }), /缺少时区/);
});

test('only a fixed, unbounded once-per-year iOS rule is eligible; unsupported rules remain once', () => {
  const assess = (recurrenceRule, patch = {}) => assessCalendarImportRecurrence({ recurrenceRule, date: '2026-12-10', platform: 'ios', ...patch });
  assert.equal(assess(null).kind, 'once');
  assert.equal(assess(annualRule).kind, 'yearly');
  assert.equal(assess({ ...annualRule, monthsOfTheYear: [12], daysOfTheMonth: [10], daysOfTheWeek: [] }).kind, 'yearly');
  for (const rule of [
    { frequency: 'weekly' }, { frequency: 'monthly' }, { ...annualRule, interval: 2 },
    { ...annualRule, endDate: '2030-12-10' }, { ...annualRule, occurrence: 5 },
    { ...annualRule, daysOfTheWeek: [{ dayOfTheWeek: 2, weekNumber: 1 }] },
    { ...annualRule, monthsOfTheYear: [6, 12] }, { ...annualRule, monthsOfTheYear: [6] },
    { ...annualRule, daysOfTheMonth: [10, 20] }, { ...annualRule, daysOfTheMonth: [-1] },
    { ...annualRule, daysOfTheYear: [344] }, { ...annualRule, weeksOfTheYear: [1] },
    { ...annualRule, setPositions: [1] }, { ...annualRule, opaqueRule: 'BYHOUR=8,12' },
  ]) {
    const assessment = assess(rule);
    assert.equal(assessment.kind, 'unsupported', JSON.stringify(rule));
    assert.match(assessment.message, /仅保存本次日期/);
  }
  assert.equal(assess(annualRule, { platform: 'android' }).kind, 'unsupported');
  assert.match(assess(annualRule, { platform: 'android' }).message, /未完整提供/);
  assert.equal(assess(annualRule, { isDetached: true }).kind, 'unsupported');
  assert.equal(assess(null, { originalId: 'original-event' }).kind, 'unsupported');
});

test('preview defaults have no inferred birthday, person, annual repeat or reminder', () => {
  const [item] = preview([event({ title: '妈妈生日', notes: '私密备注', location: '私密地点', organizerEmail: 'private@example.com', recurrenceRule: annualRule })]).items;
  assert.equal(item.draft.title, '妈妈生日');
  assert.equal(item.draft.person, '');
  assert.equal(item.draft.repeat, 'once');
  assert.equal(item.draft.remind, false);
  assert.equal(item.draft.calendar, 'gregorian');
  assert.equal(item.recurrence.kind, 'yearly');
  assert.equal(Object.hasOwn(item, 'notes'), false);
  assert.equal(Object.hasOwn(item.draft, 'location'), false);
  assert.deepEqual(Object.keys(JSON.parse(item.draft.sourceRef)), ['version', 'calendarId', 'eventId', 'occurrence']);
  const payload = JSON.stringify(prepareCalendarMemoryImport([item]));
  for (const secret of ['私密备注', '私密地点', 'private@example.com']) assert.equal(payload.includes(secret), false);
});

test('preview filters date boundaries, cancelled/foreign sources, invalid dates and duplicates explicitly', () => {
  const first = event({ id: 'start', startDate: '2026-11-30T16:00:00Z' });
  const result = preview([
    first, first,
    event({ id: 'before', startDate: '2026-11-30T15:59:59Z' }),
    event({ id: 'end', startDate: '2027-11-30T16:00:00Z' }),
    event({ id: 'cancelled', status: 'canceled' }),
    event({ id: 'foreign', calendarId: 'not-selected' }),
    event({ id: 'invalid', startDate: 'invalid' }),
    event({ id: '' }),
  ]);
  assert.equal(result.status, 'ready');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].draft.date, '2026-12-01');
  assert.equal(result.skippedCount, 3);
  assert.equal(result.duplicateCount, 1);
});

test('all-day Android import uses the calendar local zone instead of storage UTC, with an explicit warning', () => {
  const [item] = preview([event({ timeZone: 'UTC', allDay: true, startDate: '2026-12-10T00:00:00Z' })], {
    platform: 'android', calendars: [{ ...calendars[0], timeZone: 'America/Los_Angeles' }], deviceTimeZone: 'America/Los_Angeles',
  }).items;
  assert.equal(item.draft.date, '2026-12-10');
  assert.equal(item.draft.timeZone, 'America/Los_Angeles');
  assert.ok(item.warnings.length > 0);
});

test('missing/invalid time zones fall back locally and are disclosed for review', () => {
  const [item] = preview([event({ timeZone: 'bad/timezone' })]).items;
  assert.equal(item.draft.timeZone, 'Asia/Shanghai');
  assert.ok(item.warnings.length > 0);
});

test('occurrence keys ignore volatile instance IDs, displayed fields and calendar names', () => {
  const a = preview([event({ recurrenceRule: { frequency: 'weekly' }, instanceId: 'volatile-1' })]).items[0];
  const b = preview([event({ recurrenceRule: { frequency: 'weekly' }, title: '已重命名', instanceId: 'volatile-2' })], { calendars: [{ ...calendars[0], title: '新日历名' }] }).items[0];
  assert.equal(a.draft.key, b.draft.key);
  assert.equal(a.draft.sourceRef, b.draft.sourceRef);
  const changed = { ...a, draft: { ...a.draft, title: '修改后的名称', person: '家人', date: '2027-01-01', remind: true, key: 'forged-key', sourceRef: '{"notes":"forged"}' } };
  const [saved] = prepareCalendarMemoryImport([changed]);
  assert.equal(saved.key, a.draft.key);
  assert.equal(saved.sourceRef, a.draft.sourceRef);
  assert.equal(saved.date, '2027-01-01');
  assert.equal(saved.person, '家人');
  assert.equal(saved.remind, true);
});

test('moved iOS exceptions retain original occurrence identity and are single-use only', () => {
  const originalStartDate = '2026-12-10T02:00:00Z';
  const original = preview([event({ startDate: originalStartDate, originalStartDate, recurrenceRule: { frequency: 'weekly' } })]).items[0];
  const moved = preview([event({ startDate: '2026-12-11T02:00:00Z', originalStartDate, recurrenceRule: annualRule, isDetached: true })]).items[0];
  assert.equal(original.draft.key, moved.draft.key);
  assert.equal(moved.draft.date, '2026-12-11');
  assert.equal(moved.recurrence.kind, 'unsupported');
});

test('repeated occurrences stay separate single dates and cannot silently become multiple anniversaries', () => {
  const result = preview([
    event({ recurrenceRule: { frequency: 'weekly' } }),
    event({ recurrenceRule: { frequency: 'weekly' }, startDate: '2026-12-17T02:00:00Z' }),
  ]);
  const drafts = prepareCalendarMemoryImport(result.items);
  assert.equal(drafts.length, 2);
  assert.equal(new Set(drafts.map((draft) => draft.key)).size, 2);
  assert.ok(drafts.every((draft) => draft.repeat === 'once'));
  assert.throws(() => prepareCalendarMemoryImport([{ ...result.items[0], draft: { ...result.items[0].draft, repeat: 'yearly' } }]), /规则不受支持/);
});

test('explicit annual memories have a stable series key across years and reject mixed/multiple occurrences', () => {
  const a = preview([event({ recurrenceRule: annualRule })]).items[0];
  const b = preview([event({ recurrenceRule: annualRule, startDate: '2027-12-10T02:00:00Z' })], { range: { startDate: '2027-12-01', endDate: '2028-12-01' } }).items[0];
  const yearly = (item) => ({ ...item, draft: { ...item.draft, repeat: 'yearly' } });
  const [savedA] = prepareCalendarMemoryImport([yearly(a)]);
  const [savedB] = prepareCalendarMemoryImport([yearly(b)]);
  assert.equal(savedA.key, savedB.key);
  assert.equal(savedA.sourceRef, savedB.sourceRef);
  assert.equal(JSON.parse(savedA.sourceRef).occurrence, 'series:yearly');
  assert.throws(() => prepareCalendarMemoryImport([yearly(a), yearly(b)]), /同一系列/);
  assert.throws(() => prepareCalendarMemoryImport([yearly(a), b]), /同一系列/);
  assert.throws(() => prepareCalendarMemoryImport([a, yearly(b)]), /同一系列/);
  assert.throws(() => prepareCalendarMemoryImport([a, a]), /重复勾选/);
});

test('source keys are standard SHA-256 of fixed-order canonical JSON, independent of property order', () => {
  const source = { version: 1, calendarId: '日历:家庭/é', eventId: 'event:"\\\n', occurrence: 'time:2026-12-10T02:00:00.000Z' };
  const canonical = JSON.stringify(source);
  const expected = `calendar:v1:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
  assert.equal(calendarMemorySourceKey(source), expected);
  assert.equal(calendarMemorySourceKey({ occurrence: source.occurrence, eventId: source.eventId, calendarId: source.calendarId, version: source.version }), expected);
  assert.match(expected, /^calendar:v1:[0-9a-f]{64}$/);
  assert.equal(expected.length, 76);
});

test('long Unicode native IDs retain complete source data and always produce a key below 200 characters', () => {
  const calendarId = `日历:${'家'.repeat(150)}`;
  const eventId = `事件:${'友'.repeat(300)}`;
  const result = preview([event({ id: eventId, calendarId })], { calendars: [{ id: calendarId, title: '家庭日历', timeZone: 'Asia/Shanghai' }] });
  assert.equal(result.items.length, 1);
  const [draft] = prepareCalendarMemoryImport(result.items);
  assert.match(draft.key, /^calendar:v1:[0-9a-f]{64}$/);
  assert.equal(draft.key.length, 76);
  assert.ok(draft.key.length <= 200);
  assert.ok(draft.sourceRef.trim().length <= 1000);
  const source = JSON.parse(draft.sourceRef);
  assert.equal(source.calendarId, calendarId);
  assert.equal(source.eventId, eventId);
});

test('canonical source hashing distinguishes Unicode, normalization forms, whitespace, escapes and delimiters', () => {
  const source = (calendarId, eventId, occurrence) => ({ version: 1, calendarId, eventId, occurrence });
  const sources = [
    source('a:b', 'c', 'd'), source('a', 'b:c', 'd'), source('a', 'b', 'c:d'),
    source('a%3Ab', 'c', 'd'), source('日历', '事件', 'date:2026-12-10'),
    source('日历', '事件', 'date:2026-12-11'), source('é', '事件', 'd'), source('e\u0301', '事件', 'd'),
    source('日历 ', '事件', 'd'), source('日历', '事件', 'd'),
    source('a"', 'b\\c', 'd\n'), source('a', '"b\\c', 'd\n'),
    source('\ud800', 'event', 'd'), source('\ufffd', 'event', 'd'),
  ];
  const keys = sources.map(calendarMemorySourceKey);
  assert.equal(new Set(keys).size, sources.length);
  assert.ok(keys.every((key) => /^calendar:v1:[0-9a-f]{64}$/.test(key)));
});

test('source keys survive independent process restarts and changes to all review fields', () => {
  const item = preview([event({ id: '长事件:é', calendarId: calendars[0].id })]).items[0];
  const source = JSON.parse(item.draft.sourceRef);
  const moduleUrl = new URL('../src/services/memoryCalendarImport.ts', import.meta.url).href;
  const script = `const { calendarMemorySourceKey } = await import(${JSON.stringify(moduleUrl)}); process.stdout.write(calendarMemorySourceKey(JSON.parse(process.argv[1])));`;
  const restarted = Array.from({ length: 2 }, () => spawnSync(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify(source)], { encoding: 'utf8' }));
  for (const result of restarted) {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, item.draft.key);
  }
  const [edited] = prepareCalendarMemoryImport([{ ...item, draft: {
    ...item.draft, title: '新名称', person: '家人', date: '2027-03-01', timeZone: 'Europe/Paris', remind: true,
    key: 'forged-key', sourceRef: 'forged-source',
  } }]);
  assert.equal(edited.key, item.draft.key);
  assert.equal(edited.sourceRef, item.draft.sourceRef);
});

test('sourceRef accepts exactly 1000 characters, rejects 1001 before save and never truncates native IDs', () => {
  const baseline = preview([event({ id: 'e' })]).items[0];
  const sourceOverhead = baseline.draft.sourceRef.trim().length - 1;
  const exactly = preview([event({ id: 'e'.repeat(1000 - sourceOverhead) })]).items[0];
  const oversized = preview([event({ id: 'e'.repeat(1001 - sourceOverhead) })]).items[0];
  assert.equal(exactly.draft.sourceRef.trim().length, 1000);
  assert.equal(oversized.draft.sourceRef.trim().length, 1001);
  assert.equal(prepareCalendarMemoryImport([exactly])[0].sourceRef, exactly.draft.sourceRef);
  assert.throws(() => prepareCalendarMemoryImport([oversized]), /来源标识.*1000.*无法保存/);
  assert.equal(JSON.parse(oversized.draft.sourceRef).eventId.length, 1001 - sourceOverhead);
  assert.match(calendarMemorySourceRefIssue(oversized, 'once'), /来源标识.*1000.*无法保存/);
  assert.equal(calendarMemorySourceRefIssue(exactly, 'once'), null);
  // Forging a short draft source must not bypass validation of immutable local source metadata.
  assert.throws(() => prepareCalendarMemoryImport([{ ...oversized, draft: { ...oversized.draft, sourceRef: '{}' } }]), /来源标识.*1000/);
  // Escaped IDs are measured after JSON serialization, using the backend's trimmed string length.
  const escaped = preview([event({ id: '"'.repeat(500) })]).items[0];
  assert.ok(escaped.eventId.length < 1000);
  assert.ok(escaped.draft.sourceRef.trim().length > 1000);
  assert.throws(() => prepareCalendarMemoryImport([escaped]), /来源标识.*1000/);
});

test('sourceRef length validation follows the actual selected occurrence or annual series identity', () => {
  const baseline = preview([event({ id: 'e', recurrenceRule: annualRule })]).items[0];
  const sourceOverhead = baseline.draft.sourceRef.trim().length - 1;
  const item = preview([event({ id: 'e'.repeat(1001 - sourceOverhead), recurrenceRule: annualRule })]).items[0];
  assert.ok(calendarMemorySourceRefIssue(item, 'once'));
  assert.equal(calendarMemorySourceRefIssue(item, 'yearly'), null);
  const [yearly] = prepareCalendarMemoryImport([{ ...item, draft: { ...item.draft, repeat: 'yearly' } }]);
  assert.ok(yearly.sourceRef.trim().length <= 1000);
  assert.equal(JSON.parse(yearly.sourceRef).eventId, item.eventId);
  assert.equal(JSON.parse(yearly.sourceRef).occurrence, 'series:yearly');
  const oversized = preview([event({ id: 'e'.repeat(1100), recurrenceRule: annualRule })]).items[0];
  assert.throws(() => prepareCalendarMemoryImport([{ ...oversized, draft: { ...oversized.draft, repeat: 'yearly' } }]), /来源标识.*1000.*无法保存/);
});

test('save validation rejects invalid dates, time zones, titles, unsupported repeats and missing source', () => {
  const item = preview([event()]).items[0];
  assert.throws(() => prepareCalendarMemoryImport([]), /勾选/);
  for (const patch of [{ date: '2026-02-30' }, { timeZone: 'invalid' }, { title: '   ' }, { repeat: 'yearly' }, { calendar: 'lunar' }, { remind: 'true' }]) {
    assert.throws(() => prepareCalendarMemoryImport([{ ...item, draft: { ...item.draft, ...patch } }]));
  }
  assert.throws(() => prepareCalendarMemoryImport([{ ...item, eventId: '' }]), /稳定日历来源/);
  const [trimmed] = prepareCalendarMemoryImport([{ ...item, draft: { ...item.draft, title: '  聚餐  ', person: ' 家人 ', timeZone: ' Asia/Shanghai ' } }]);
  assert.equal(trimmed.title, '聚餐');
  assert.equal(trimmed.person, '家人');
  assert.equal(trimmed.timeZone, 'Asia/Shanghai');
});

test('a preview overflow is explicit and returns no silently truncated subset', () => {
  const events = Array.from({ length: CALENDAR_IMPORT_LIMIT + 1 }, (_, index) => event({ id: `event-${index}` }));
  const result = preview(events);
  assert.equal(result.status, 'limit');
  assert.equal(result.occurrenceCount, CALENDAR_IMPORT_LIMIT + 1);
  assert.equal(result.items.length, 0);
  assert.equal(preview(events.slice(0, CALENDAR_IMPORT_LIMIT)).items.length, CALENDAR_IMPORT_LIMIT);
});

test('windowed reads deduplicate overlaps and retain local boundary dates', async () => {
  const calls = [];
  const result = await collectCalendarImportPreview({
    calendars, range: { startDate: '2026-12-01', endDate: '2027-02-01' }, platform: 'ios', deviceTimeZone: 'Asia/Shanghai',
    readEvents: async (start, end) => {
      calls.push([start, end]);
      return [event(), event({ id: 'later', startDate: '2027-01-15T00:00:00Z' })];
    },
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([start, end]) => end.getTime() - start.getTime() <= 30 * 86_400_000));
  assert.equal(result.items.length, 2);
  assert.equal(result.duplicateCount, 4);
  assert.deepEqual(result.items.map((item) => item.draft.date), ['2026-12-10', '2027-01-15']);
});

test('windowed reads stop at the cap without exposing a partial import selection', async () => {
  let calls = 0;
  const result = await collectCalendarImportPreview({
    calendars, range, platform: 'ios', deviceTimeZone: 'Asia/Shanghai',
    readEvents: async () => {
      calls += 1;
      return Array.from({ length: 160 }, (_, index) => event({ id: `${calls}-${index}` }));
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.status, 'limit');
  assert.ok(result.occurrenceCount > CALENDAR_IMPORT_LIMIT);
  assert.deepEqual(result.items, []);
});

test('cancelled reads, failures and invalid calendar counts do not yield partial results', async () => {
  const base = { calendars, range, platform: 'ios', deviceTimeZone: 'Asia/Shanghai' };
  let reads = 0;
  await assert.rejects(() => collectCalendarImportPreview({ ...base, isCancelled: () => true, readEvents: async () => { reads += 1; return []; } }), /取消/);
  assert.equal(reads, 0);
  await assert.rejects(() => collectCalendarImportPreview({ ...base, readEvents: async () => { throw new Error('permission revoked'); } }), /permission revoked/);
  await assert.rejects(() => collectCalendarImportPreview({ ...base, calendars: [], readEvents: async () => [] }), /请选择/);
  await assert.rejects(() => collectCalendarImportPreview({ ...base, calendars: Array.from({ length: 7 }, (_, index) => ({ id: `${index}`, title: '日历' })), readEvents: async () => [] }), /请选择/);
});
