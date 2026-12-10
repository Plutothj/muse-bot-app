import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMemoryNodes } from '../src/services/memoryGraphModel.ts';
import { MEMORY_CLOUD_PAGE_SIZE, buildMemoryWords } from '../src/services/memoryWordCloud.ts';

const fact = (id, patch = {}) => ({
  id, category: 'preference', factKey: `key:${id}`, content: '喜欢红茶', confidence: 0.8,
  visibility: 'private', status: 'active', updatedAt: '2026-12-10T00:00:00Z', ...patch,
});
const node = (id, patch = {}) => ({
  id: `fact:${id}`, category: 'preference', title: '生活偏好', body: '喜欢红茶', editable: true, ...patch,
});
const date = (patch = {}) => ({
  title: '生日', person: '妈妈', date: '06-20', calendar: 'gregorian', repeat: 'yearly',
  timeZone: 'Asia/Shanghai', remind: false, ...patch,
});

for (const count of [0, 1, 2, 32]) {
  test(`layout supports ${count} source memories without poles or overlapping points`, () => {
    const source = Object.freeze(Array.from({ length: count }, (_, index) => Object.freeze(node(String(index)))));
    const words = buildMemoryWords(source);
    assert.equal(words.length, count);
    assert.deepEqual(buildMemoryWords(source), words, 'unchanged data has stable layout');
    const locations = new Set();
    for (const [index, word] of words.entries()) {
      assert.equal(word.node, source[index]);
      assert.equal(word.point.length, 3);
      assert.ok(word.point.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(...word.point) - 1) < 1e-10, 'positions lie on a unit sphere');
      assert.ok(Math.abs(word.point[1]) < 1, 'text stays away from the poles');
      locations.add(word.point.join(','));
    }
    assert.equal(locations.size, count);
  });
}

test('default page size is 32 and all pages cover the original nodes in order', () => {
  assert.equal(MEMORY_CLOUD_PAGE_SIZE, 32);
  const source = buildMemoryNodes(Array.from({ length: 205 }, (_, index) => fact(String(index))), []);
  assert.equal(buildMemoryWords(source).length, 32);
  const visited = [];
  for (let offset = 0; offset < source.length; offset += MEMORY_CLOUD_PAGE_SIZE) {
    visited.push(...buildMemoryWords(source, offset));
  }
  assert.deepEqual(visited.map((word) => word.node.id), source.map((item) => item.id));
  visited.forEach((word, index) => assert.equal(word.node, source[index]));
  assert.equal(visited.length, source.length);
  assert.equal(new Set(visited.map((word) => word.node.id)).size, source.length);
  assert.deepEqual(buildMemoryWords(source, source.length), []);
  assert.deepEqual(buildMemoryWords(source, 0, 0), []);
  assert.deepEqual(buildMemoryWords(source, 31, 2).map((word) => word.node.id), ['fact:31', 'fact:32']);
  assert.deepEqual(buildMemoryWords(source, 204).map((word) => word.node.id), ['fact:204']);
});

test('equal labels retain separate real fact/profile IDs, source references and edit metadata', () => {
  const facts = [fact('tea-one'), fact('tea-two')];
  const profile = { id: 'hobby:兴趣爱好:0', key: 'hobby', label: '兴趣爱好', content: '喜欢红茶', editable: false, sourceRef: 'conversation:original' };
  const source = buildMemoryNodes(facts, [profile]);
  source.forEach(Object.freeze);
  Object.freeze(source);
  const words = buildMemoryWords(source);
  assert.deepEqual(words.map((word) => word.label), ['喜欢红茶', '喜欢红茶', '喜欢红茶']);
  assert.deepEqual(words.map((word) => word.node.id), ['profile:hobby:兴趣爱好:0', 'fact:tea-one', 'fact:tea-two']);
  words.forEach((word, index) => assert.equal(word.node, source[index]));
  assert.equal(words[0].node.profile, profile);
  assert.equal(words[0].node.editable, false);
  assert.equal(words[0].node.profile.sourceRef, 'conversation:original');
  assert.equal(words[1].node.fact, facts[0]);
  assert.equal(words[2].node.fact, facts[1]);
});

test('profile and generic fact labels use the first readable sentence or delimited phrase', () => {
  const source = buildMemoryNodes([
    fact('tea', { factKey: 'coffee_pref', content: '喜欢红茶。晚上不喝咖啡' }),
    fact('breakfast', { content: '早餐吃粥，晚餐清淡' }),
    fact('english', { content: 'Enjoys hiking. Prefers quiet trails.' }),
  ], [
    { id: 'exercise', key: 'exercise_habit', label: '运动习惯', content: '周末跑步 · 常去河边', editable: true },
    { id: 'city', key: 'home_city', label: '常住城市', content: '上海\n偶尔去杭州', editable: true },
    { id: 'wake', key: 'wake_time', label: '起床时间', content: '- **起床时间**：07:30；周末晚起', editable: true },
  ]);
  assert.deepEqual(buildMemoryWords(source).map((word) => word.label), [
    '周末跑步', '上海', '07:30', '喜欢红茶', '早餐吃粥', 'Enjoys hi…',
  ]);
});

test('meaningful titles and explicit relationship descriptions remain recognizable', () => {
  const source = [
    node('trip', { category: 'project', title: '北海道滑雪', body: '计划明年二月出发。需要提前订票' }),
    node('partner', { category: 'relationship', title: '伴侣小林', body: '喜欢周末一起徒步。忌口花生' }),
    node('family', { category: 'relationship', title: '重要关系', body: '妈妈喜欢园艺 · 每周联系', person: '妈妈' }),
  ];
  const words = buildMemoryWords(source);
  assert.deepEqual(words.map((word) => word.label), ['北海道滑雪', '伴侣小林', '妈妈喜欢园艺']);
  assert.equal(words[2].node.person, '妈妈');
  assert.equal(words[1].node.body, '喜欢周末一起徒步。忌口花生');
});

test('important dates combine the explicit person and title without repeating a person already in the title', () => {
  const dates = [date(), date({ title: '妈妈的生日' }), date({ person: '爸爸' }), date({ title: '结婚纪念日', person: '我和小林' })];
  const source = buildMemoryNodes(dates.map((value, index) => fact(String(index), {
    category: 'important_date', factKey: 'birthday', importantDate: value, content: JSON.stringify(value),
  })), []);
  const words = buildMemoryWords(source);
  assert.deepEqual(words.map((word) => word.label), ['妈妈的生日', '妈妈的生日', '爸爸的生日', '我和小林的结婚纪念日']);
  assert.equal(words[0].node.person, '妈妈');
  assert.equal(words[0].node.fact.importantDate, dates[0]);
  assert.equal(words[0].node.fact.content, JSON.stringify(dates[0]));
  assert.equal(new Set(words.map((word) => word.node.id)).size, dates.length);
});

test('unstructured dates use their title and known date metadata can fill in an absent node person', () => {
  const knownDate = date({ person: '小林', title: '生日' });
  const source = [
    node('unconfirmed', { category: 'important_date', title: '春节附近的生日', body: '妈妈 · 日期待确认' }),
    node('metadata', { category: 'important_date', title: '生日', body: JSON.stringify(knownDate), fact: fact('metadata', { importantDate: knownDate }) }),
    node('unknown-person', { category: 'important_date', title: '结婚纪念日', body: '{"unrecognized":"private-details"}' }),
  ];
  assert.deepEqual(buildMemoryWords(source).map((word) => word.label), ['春节附近的生日', '小林的生日', '结婚纪念日']);
});

test('long Chinese labels are shortened and the original full content remains on the original node', () => {
  const body = '每周六早晨都会去河边公园跑步并且顺路买早餐';
  const original = Object.freeze(node('long', { body }));
  const [word] = buildMemoryWords([original]);
  assert.equal(word.label, '每周六早晨都会去河…');
  assert.equal(Array.from(word.label).length, 10);
  assert.equal(word.node, original);
  assert.equal(word.node.body, body);
});

test('truncation preserves whole emoji, flags, modifiers, variation selectors, keycaps and ZWJ sequences', () => {
  const samples = [
    ['👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦最喜…'],
    ['👩🏽‍💻', '👩🏽‍💻最喜欢的周…'],
    ['🇨🇳', '🇨🇳最喜欢的周末活…'],
    ['❤️', '❤️最喜欢的周末活…'],
    ['1️⃣', '1️⃣最喜欢的周末…'],
    ['🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}最喜…'],
  ];
  for (const [emoji, expected] of samples) {
    const body = `${emoji}最喜欢的周末活动是出去徒步`;
    const [word] = buildMemoryWords([node(emoji, { body })]);
    assert.equal(word.label, expected);
    assert.ok(Array.from(word.label).length <= 10);
    assert.equal(word.node.body, body);
    const atBoundary = buildMemoryWords([node(`boundary:${emoji}`, { body: `周末喜欢户外徒步${emoji}以及登山` })])[0].label;
    assert.equal(atBoundary, '周末喜欢户外徒步…', 'an emoji that does not fit is omitted as a whole');
  }
  const oversized = '👨🏽‍👩🏽‍👧🏽‍👦🏽';
  const [word] = buildMemoryWords([node('oversized', { body: `${oversized}全家一起出游` })]);
  assert.equal(word.label, `${oversized}…`, 'a single extended emoji stays whole even when it exceeds the approximate limit');
});

test('JSON bodies fall back to real titles without exposing arbitrary fields or inventing decorative words', () => {
  const bodies = [
    '{"secret":"private-token","lat":31.2,"lng":121.4}',
    '["private-token",{"internal":"hidden"}]',
    '```json\n{"secret":"private-token"}\n```',
    '{"secret":"unfinished',
  ];
  const words = buildMemoryWords(bodies.map((body, index) => node(String(index), { title: '常去地点', body })));
  assert.deepEqual(words.map((word) => word.label), bodies.map(() => '常去地点'));
  words.forEach((word, index) => {
    assert.equal(word.node.body, bodies[index]);
    assert.doesNotMatch(word.label, /[{}\[\]`]|private|secret|lat|lng/);
  });
  assert.equal(buildMemoryWords([node('empty', { title: '', body: '' })])[0].label, '');
});
