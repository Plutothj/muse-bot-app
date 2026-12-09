import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanMemoryLabel,
  formatMemoryContent,
  formatProfileContent,
  presentProfile,
} from '../src/services/memoryPresentation.ts';

test('profile values remove Markdown labels without showing a whole working-memory block', () => {
  const block = '- **起床时间**: 07:30\n- **就寝时间**: 23:00';
  assert.equal(formatProfileContent(block, '起床时间'), '07:30');
  assert.equal(formatProfileContent(block, '就寝时间'), '23:00');
  assert.equal(formatProfileContent('- **称呼**:', '称呼'), '');
  assert.equal(cleanMemoryLabel('- **称呼**:'), '称呼');
  assert.equal(formatProfileContent('周末经常去公园\n有时跑步', '运动习惯'), '周末经常去公园\n有时跑步');
});

test('place JSON is shown as a name and address rather than serialization', () => {
  const raw = JSON.stringify({ label: '家', address: '上海市徐汇区', lat: 31.2, lng: 121.4, source: 'user' });
  assert.equal(formatMemoryContent(raw, '常去地点 · 家', undefined, 'place:home'), '家 · 上海市徐汇区');
  assert.equal(formatMemoryContent(raw, '常去地点 · 家', '', 'place:home'), '家 · 上海市徐汇区');
  assert.equal(formatMemoryContent('{"lat":31.2,"lng":121.4}', '地点', undefined, 'place:home'), '纬度 31.2000，经度 121.4000');
  assert.equal(formatMemoryContent('- **饮食偏好**：不吃香菜', '饮食偏好'), '不吃香菜');
});

test('ambiguous legacy keys never become guessed API keys or editable duplicate rows', () => {
  const profile = {
    completeness: 50,
    settled: false,
    fields: [
      { key: 'schedule', label: '起床时间', ask: '', why: '' },
      { key: 'schedule', label: '就寝时间', ask: '', why: '' },
    ],
    filled: [
      { key: 'schedule', label: '起床时间', content: '- **起床时间**: 07:30' },
      { key: 'schedule', label: '就寝时间', content: '- **就寝时间**: 23:00' },
    ],
    missing: [],
  };
  const visible = presentProfile(profile);
  assert.equal(new Set(visible.filled.map((field) => field.id)).size, 2);
  assert.deepEqual(visible.filled.map((field) => field.key), ['schedule', 'schedule']);
  assert.deepEqual(visible.filled.map((field) => field.editable), [false, false]);
  assert.deepEqual(visible.filled.map((field) => field.content), ['07:30', '23:00']);
  assert.deepEqual(profile.filled.map((field) => field.content), ['- **起床时间**: 07:30', '- **就寝时间**: 23:00']);
});

test('independent fields stay editable and empty placeholders stay out of filled fields', () => {
  const visible = presentProfile({
    completeness: 50, settled: false, fields: [], missing: [],
    filled: [
      { key: 'wake_time', label: '起床时间', content: '07:30' },
      { key: 'sleep_time', label: '就寝时间', content: '23:00' },
      { key: 'display_name', label: '称呼', content: '- **称呼**:' },
    ],
  });
  assert.equal(visible.filled.length, 2);
  assert.ok(visible.filled.every((field) => field.editable));
  assert.equal(visible.ambiguousKeys.size, 0);
});
