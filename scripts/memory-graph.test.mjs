import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMemoryNodes,
  buildMemorySphere,
  filterMemoryNodes,
  importantDateError,
  importantDateGroup,
  readMemoryDate,
} from '../src/services/memoryGraphModel.ts';
import { formatMemoryContent, presentProfile } from '../src/services/memoryPresentation.ts';

const date = (patch = {}) => ({ title: '妈妈的生日', person: '妈妈', date: '06-20', calendar: 'gregorian', repeat: 'yearly', timeZone: 'Asia/Shanghai', remind: false, ...patch });
const fact = (id, patch = {}) => ({ id, category: 'preference', factKey: `key:${id}`, content: `记忆 ${id}`, confidence: 0.8, visibility: 'private', status: 'active', updatedAt: '2026-12-10T00:00:00Z', ...patch });

test('graph uses only real active records and never merges two memories by matching text', () => {
  const source = [fact('one', { content: '喜欢茶' }), fact('two', { content: '喜欢茶' }), fact('one'), fact('deleted', { status: 'deleted' }), fact('empty', { content: ' ' })];
  const nodes = buildMemoryNodes(source, []);
  assert.deepEqual(nodes.map((node) => node.id), ['fact:one', 'fact:two']);
  assert.equal(nodes[0].fact, source[0]);
});

test('ambiguous profile fields stay read only and important dates are never hidden by legacy profile slots', () => {
  const profile = presentProfile({ completeness: 0, settled: false, fields: [], missing: [], filled: [
    { key: 'schedule', label: '起床时间', content: '07:00' }, { key: 'schedule', label: '就寝时间', content: '23:00' },
    { key: 'birthday', label: '旧生日', content: '还没确认' },
  ] });
  const nodes = buildMemoryNodes([fact('bday', { factKey: 'birthday', category: 'important_date', importantDate: date(), content: JSON.stringify(date()) })], profile.filled);
  assert.equal(nodes.length, 4);
  assert.ok(nodes.filter((node) => node.profile?.key === 'schedule').every((node) => !node.editable));
  assert.equal(nodes.find((node) => node.id === 'fact:bday').category, 'important_date');
});

test('different profile and fact values sharing a key both stay searchable with real IDs', () => {
  const profile = presentProfile({ completeness: 10, settled: false, fields: [], missing: [], filled: [{ key: 'exercise_habit', label: '运动习惯', content: '每周散步' }] });
  const source = fact('fact-real', { factKey: 'exercise_habit', category: 'habit', content: '每周三晚上游泳', confidence: 0.8 });
  const nodes = buildMemoryNodes([source], profile.filled);
  assert.equal(nodes.length, 2);
  assert.equal(filterMemoryNodes(nodes, '散步').length, 1);
  assert.equal(filterMemoryNodes(nodes, '游泳')[0].fact.id, 'fact-real');
  assert.equal(filterMemoryNodes(nodes, '游泳')[0].conflictingProfile.content, '每周散步');
  assert.equal(nodes.find((node) => node.profile).conflictingFact.id, 'fact-real');
});

test('identical profile content keeps the canonical fact ID and ambiguous keys stay read only', () => {
  const profile = presentProfile({ completeness: 10, settled: false, fields: [], missing: [], filled: [{ key: 'exercise_habit', label: '运动习惯', content: '每周散步' }] });
  const nodes = buildMemoryNodes([fact('canonical', { factKey: 'exercise_habit', category: 'habit', content: '每周散步' })], profile.filled);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].id, 'fact:canonical');
  assert.equal(nodes[0].profile, undefined);
  assert.equal(nodes[0].fact.id, 'canonical');
  const ambiguous = buildMemoryNodes([fact('schedule', { factKey: 'schedule', content: '07:00' })], [
    { id: 'wake', key: 'schedule', label: '起床时间', content: '07:00', editable: false },
    { id: 'sleep', key: 'schedule', label: '就寝时间', content: '23:00', editable: false },
  ]);
  assert.equal(ambiguous.find((node) => node.id === 'fact:schedule').editable, false);
});

test('links represent category or explicit shared person, never words guessed from prose', () => {
  const nodes = [
    { id: 'a', category: 'important_date', title: '生日', body: '', person: '小林', editable: true },
    { id: 'b', category: 'relationship', title: '家人', body: '', person: '小林', editable: true },
    { id: 'c', category: 'preference', title: '小林喜欢的蛋糕', body: '小林', editable: true },
    { id: 'd', category: 'preference', title: '饮品', body: '', editable: true },
  ];
  const graph = buildMemorySphere(nodes);
  assert.deepEqual(graph.links, [{ from: 0, to: 1, reason: 'person' }, { from: 2, to: 3, reason: 'category' }]);
  for (const link of graph.links) assert.notEqual(link.from, link.to);
});

test('search and subsequent sphere windows expose memories beyond the drawing cap', () => {
  const nodes = buildMemoryNodes(Array.from({ length: 205 }, (_, index) => fact(String(index), { content: index === 204 ? '妈妈的旅行愿望' : `内容 ${index}` })), []);
  assert.equal(buildMemorySphere(nodes).nodes.length, 80);
  assert.deepEqual(filterMemoryNodes(nodes, '妈妈').map((node) => node.id), ['fact:204']);
  const visited = [0, 80, 160].flatMap((offset) => buildMemorySphere(nodes, offset).nodes.map((node) => node.id));
  assert.equal(new Set(visited).size, 205);
  assert.equal(visited.length, nodes.length);
  assert.equal(filterMemoryNodes(nodes, '妈妈', 'important_date').length, 0);
});

test('date editing validates leap days, recurrence and timezones without inferring lunar dates', () => {
  assert.equal(importantDateError(date({ date: '02-29' })), null);
  assert.match(importantDateError(date({ date: '1900-02-29' })), /不存在/);
  assert.equal(importantDateError(date({ date: '2000-02-29' })), null);
  assert.match(importantDateError(date({ date: '06-20', repeat: 'once' })), /YYYY-MM-DD/);
  assert.match(importantDateError(date({ timeZone: 'Shanghai/Invalid' })), /时区/);
  const lunar = date({ calendar: 'lunar', date: '农历八月十五', remind: false });
  assert.equal(importantDateError(lunar), null);
  assert.equal(readMemoryDate(fact('lunar', { category: 'important_date', content: JSON.stringify(lunar) })).date, '农历八月十五');
});

test('old unstructured dates need confirmation and birthday-cake preference never becomes a date', () => {
  assert.equal(readMemoryDate(fact('old', { category: 'important_date', content: '妈妈生日大概在春节附近', needsConfirmation: true })), null);
  assert.equal(readMemoryDate(fact('cake', { factKey: 'birthday_cake_preference', content: '喜欢生日蛋糕' })), null);
  assert.equal(importantDateGroup(null), '待确认日期');
  assert.equal(importantDateGroup(date({ title: '我的生日', person: '我' })), '我的生日');
  assert.equal(importantDateGroup(date()), '亲友生日');
  assert.equal(importantDateGroup(date({ title: '日历中的生日', person: '' })), '生日 · 人物待确认');
  assert.equal(importantDateGroup(date({ title: '结婚纪念日' })), '纪念日');
});

test('structured dates have a readable fallback on older servers, not raw JSON', () => {
  const output = formatMemoryContent(JSON.stringify(date()), '生日');
  assert.equal(output, '妈妈的生日 · 妈妈 · 06-20 · 公历 · 每年');
  assert.doesNotMatch(output, /[{}]|timeZone/);
  assert.match(formatMemoryContent(JSON.stringify(date({ calendar: 'lunar', date: '农历八月十五' })), '生日'), /农历八月十五 · 农历/);
});

test('expanded profile groups and provenance survive presentation and graph mapping', () => {
  const profile = presentProfile({ completeness: 100, settled: true, fields: [{ key: 'exercise_habit', label: '运动习惯', ask: '', why: '', group: 'routine', optional: true }], missing: [], filled: [{ key: 'exercise_habit', label: '运动习惯', content: '每周跑步', sourceRef: 'activity:event1,event2,event3', confidence: 0.7, updatedAt: '2026-12-10' }] });
  const node = buildMemoryNodes([], profile.filled)[0];
  assert.equal(node.category, 'habit');
  assert.equal(node.profile.sourceRef, 'activity:event1,event2,event3');
  assert.equal(node.profile.confidence, 0.7);
});
