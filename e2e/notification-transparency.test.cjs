const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(relativePath, mocks = {}, globals = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports, console, Date, Number,
    require(name) {
      assert.ok(name in mocks, `Unexpected import: ${name}`);
      return mocks[name];
    },
    ...globals,
  }, { filename });
  return module.exports;
}

function bridge(agent, os = 'android') {
  return load('src/services/device/nativeAgent.ts', {
    'react-native': { Platform: { OS: os } },
    'expo-audio': {},
    '../../../modules/muse-android-agent/src': { default: agent },
  });
}

const nativeState = {
  settingsEnabled: true,
  serviceBound: true,
  recentCount: 7,
  replyableCount: 2,
  latestApp: 'test.parcel.app',
  latestPostedAt: Date.parse('2026-12-10T08:30:00Z'),
};

function assertUnknownStatistics(state) {
  assert.equal(state.recentCount, null);
  assert.equal(state.replyableCount, null);
  assert.equal(state.latestPostedAt, null);
}

test('legacy bridge never equates notification access with an actual connection', async () => {
  const state = await bridge({ hasNotificationAccess: async () => true }).getNotificationListenerState();
  assert.equal(state.settingsEnabled, true);
  assert.equal(state.serviceBound, null);
  assert.equal(state.statusSource, 'legacy');
  assertUnknownStatistics(state);
});

test('legacy bridge preserves a known denial without inventing connection or counts', async () => {
  const state = await bridge({ hasNotificationAccess: async () => false }).getNotificationListenerState();
  assert.equal(state.settingsEnabled, false);
  assert.equal(state.serviceBound, null);
  assertUnknownStatistics(state);
});

test('a failed authorization query stays unknown instead of reporting denied', async () => {
  const state = await bridge({ hasNotificationAccess: async () => { throw new Error('unavailable'); } })
    .getNotificationListenerState();
  assert.equal(state.settingsEnabled, null);
  assert.equal(state.serviceBound, null);
  assertUnknownStatistics(state);
});

test('a broken state query can recover authorization but never connection or statistics', async () => {
  const state = await bridge({
    getNotificationListenerState: async () => { throw new Error('old binary'); },
    hasNotificationAccess: async () => true,
  }).getNotificationListenerState();
  assert.equal(state.settingsEnabled, true);
  assert.equal(state.serviceBound, null);
  assert.equal(state.statusSource, 'error');
  assertUnknownStatistics(state);
});

test('missing native modules and non-Android platforms do not invent denied permissions', async () => {
  for (const os of ['android', 'ios', 'web']) {
    const api = bridge(null, os);
    const state = await api.getNotificationListenerState();
    assert.equal(api.nativeAgentAvailable(), false);
    assert.equal(state.settingsEnabled, null);
    assert.equal(state.serviceBound, null);
    assert.equal(state.statusSource, 'unavailable');
    assertUnknownStatistics(state);
  }
});

test('native snapshots preserve independent authorization and actual connection states', async () => {
  for (const bound of [true, false]) {
    const state = await bridge({ getNotificationListenerState: async () => ({ ...nativeState, serviceBound: bound }) })
      .getNotificationListenerState();
    assert.equal(state.settingsEnabled, true);
    assert.equal(state.serviceBound, bound);
    assert.equal(state.recentCount, 7);
    assert.equal(state.replyableCount, 2);
    assert.equal(state.latestPostedAt, nativeState.latestPostedAt);
    assert.equal(state.statusSource, 'native');
  }
});

test('a real empty native cache is distinguishable from missing statistics', async () => {
  const state = await bridge({ getNotificationListenerState: async () => ({
    ...nativeState, recentCount: 0, replyableCount: 0, latestApp: null, latestPostedAt: null,
  }) }).getNotificationListenerState();
  assert.equal(state.recentCount, 0);
  assert.equal(state.replyableCount, 0);
  assert.equal(state.latestPostedAt, null);
  assert.equal(state.statusSource, 'native');
});

test('malformed native fields are unknown instead of coerced to ready or zero', async () => {
  for (const raw of [
    { settingsEnabled: 'true', serviceBound: 1, recentCount: -1, replyableCount: NaN, latestPostedAt: Infinity },
    { settingsEnabled: null, serviceBound: null, recentCount: 1.5, replyableCount: '2', latestPostedAt: -1 },
    {},
  ]) {
    const state = await bridge({ getNotificationListenerState: async () => raw }).getNotificationListenerState();
    assert.equal(state.settingsEnabled, null);
    assert.equal(state.serviceBound, null);
    assertUnknownStatistics(state);
  }
});

function permissionAPI(state, onOpenSettings = () => {}) {
  const catalog = load('src/services/permissions/catalog.ts');
  return load('src/services/permissions/orchestrator.ts', {
    'expo-audio': {},
    'expo-calendar': {},
    'expo-contacts': {},
    'expo-image-picker': {},
    'expo-intent-launcher': { startActivityAsync: async (action) => { onOpenSettings(action); } },
    'expo-location': {},
    'expo-notifications': {},
    'react-native': { Platform: { OS: 'android', Version: 35 } },
    'react-native-mmkv': { createMMKV: () => ({}) },
    '@/src/constants/app': {},
    '@/src/notifications': {},
    '@/src/services/context/SensorHub': {},
    '@/src/services/device/nativeAgent': { getNotificationListenerState: async () => state },
    '@/src/services/context/MotionTracker': {},
    '@/src/services/device/liveSensors': {},
    '@/src/store/useContextStore': {},
    './catalog': catalog,
  });
}

test('permission inspection keeps unknown connection separate from known disconnection', async () => {
  const state = await bridge({ hasNotificationAccess: async () => true }).getNotificationListenerState();
  const api = permissionAPI(state);
  const check = await api.inspectPermission('notification_listener');
  assert.equal(check.status, 'unknown');
  assert.match(check.badge, /未知/);
  assert.match(check.detail, /已授权|开关已开启/);
  assert.doesNotMatch(check.detail, /关闭再重开|未绑定|未连接/);
  assert.equal(check.meta.serviceBound, 'unknown');
  assert.equal(await api.checkPermission('notification_listener'), false);
  const proof = await api.verifyPermissionLive('notification_listener');
  assert.equal(proof.ok, false);
  assert.match(proof.summary, /未知/);
});

test('permission inspection does not relabel an unavailable query as denied', async () => {
  const state = await bridge(null).getNotificationListenerState();
  const api = permissionAPI(state);
  const check = await api.inspectPermission('notification_listener');
  assert.equal(check.status, 'unavailable');
  assert.equal(check.meta.settingsEnabled, 'unknown');
  const proof = await api.verifyPermissionLive('notification_listener');
  assert.equal(proof.ok, false);
  assert.doesNotMatch(proof.summary, /未开启|未绑定|未授权/);
});

test('permission inspection preserves observed disconnection and genuine denial', async () => {
  const api = permissionAPI({ ...nativeState, serviceBound: false, statusSource: 'native' });
  const check = await api.inspectPermission('notification_listener');
  assert.equal(check.meta.serviceBound, false);
  assert.match(check.badge, /未连接/);
  assert.equal((await api.verifyPermissionLive('notification_listener')).ok, false);

  const denied = permissionAPI({ ...nativeState, settingsEnabled: false, serviceBound: false, statusSource: 'native' });
  assert.equal((await denied.inspectPermission('notification_listener')).status, 'denied');
  assert.match((await denied.verifyPermissionLive('notification_listener')).summary, /未开启/);
});

test('verified connection can be usable while absent cache statistics stay unknown', async () => {
  const api = permissionAPI({ ...nativeState, recentCount: null, replyableCount: null, statusSource: 'native' });
  const check = await api.inspectPermission('notification_listener');
  assert.equal(check.status, 'granted');
  assert.equal(await api.checkPermission('notification_listener'), true);
  const proof = await api.verifyPermissionLive('notification_listener');
  assert.equal(proof.ok, true);
  assert.match(proof.summary, /未知/);
  assert.doesNotMatch(proof.summary, /null|缓存 0/);
});

test('unknown connection never claims capability and keeps explicit system settings available', async () => {
  const state = await bridge({ hasNotificationAccess: async () => true }).getNotificationListenerState();
  const opened = [];
  const api = permissionAPI(state, (action) => opened.push(action));
  assert.equal(api.isPermissionUsable('unknown'), false);
  assert.equal((await api.collectDevicePermissionSummary()).notificationListener, false);
  const pending = await api.listPendingWizardKeys(new Set(), ['notification_listener']);
  assert.equal(pending.join(','), 'notification_listener');
  assert.equal(opened.length, 0);

  // The existing Primer calls this only after the user confirms its explanation.
  const outcome = await api.requestPermission('notification_listener');
  assert.equal(opened.length, 1);
  assert.equal(opened[0], 'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, 'unknown');
  assert.equal(outcome.openedSettings, true);
});

test('authorization query errors stay unknown and read-only in the permission flow', async () => {
  const state = await bridge({
    getNotificationListenerState: async () => { throw new Error('unavailable'); },
    hasNotificationAccess: async () => { throw new Error('unavailable'); },
  }).getNotificationListenerState();
  const opened = [];
  const api = permissionAPI(state, (action) => opened.push(action));
  const check = await api.inspectPermission('notification_listener');
  assert.equal(check.status, 'unknown');
  assert.equal(check.meta.settingsEnabled, 'unknown');
  assert.equal(await api.checkPermission('notification_listener'), false);
  assert.equal((await api.verifyPermissionLive('notification_listener')).ok, false);
  assert.equal(opened.length, 0);
});

// A small hook harness exercises the actual component's effects and handlers
// without loading React Native or adding a rendering dependency.
function panelHarness(readState, { os = 'android', theme = 'light' } = {}) {
  const cells = [];
  let cursor = 0;
  let focusEffect;
  let cleanup;
  let reads = 0;
  let haptics = 0;
  const primers = [];
  const listeners = new Set();
  const appState = {
    addEventListener(_event, listener) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = initial;
      return [cells[index], (next) => {
        cells[index] = typeof next === 'function' ? next(cells[index]) : next;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = { current: initial };
      return cells[index];
    },
    useCallback(callback, dependencies) {
      const index = cursor++;
      const previous = cells[index];
      if (!previous || dependencies.some((value, i) => value !== previous.dependencies[i])) {
        cells[index] = { callback, dependencies };
      }
      return cells[index].callback;
    },
  };
  const tokens = load('src/theme/tokens.ts');
  const jsx = (type, props) => ({ type, props });
  const { MemorySourcesPanel } = load('src/components/memory/MemorySourcesPanel.tsx', {
    react: hooks,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-router': { useFocusEffect: (effect) => { focusEffect = effect; } },
    'expo-haptics': {
      ImpactFeedbackStyle: { Light: 'light' },
      impactAsync: async () => { haptics += 1; },
      selectionAsync: async () => { haptics += 1; },
    },
    'react-native': {
      AppState: appState,
      Platform: { OS: os },
      Pressable: 'Pressable', Text: 'Text', View: 'View',
      StyleSheet: { create: (styles) => styles },
    },
    '@/src/components/sheets/sheetBus': {
      useSheetBus: () => ({ openPermissionPrimer: (...args) => primers.push(args) }),
    },
    '@/src/components/ui/spec': {
      ListRow: 'ListRow', SectionHeading: 'SectionHeading', SurfaceBlock: 'SurfaceBlock',
      Typography: tokens.Typography,
      useSpecPalette: () => tokens.Colors[theme],
    },
    '@/src/services/device/nativeAgent': {
      getNotificationListenerState: () => { reads += 1; return readState(); },
    },
    '@/src/theme/tokens': tokens,
  });
  function expand(node) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props.children) } };
  }
  function render() {
    cursor = 0;
    return expand(MemorySourcesPanel());
  }
  return {
    primers,
    render,
    mount() { render(); cleanup = focusEffect(); },
    changeState(state) { for (const listener of listeners) listener(state); },
    unmount() { cleanup(); },
    get reads() { return reads; },
    get haptics() { return haptics; },
    get listenerCount() { return listeners.size; },
  };
}

function findNode(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate);
      if (found) return found;
    }
    return undefined;
  }
  if (predicate(node)) return node;
  return findNode(node.props?.children, predicate);
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const findAction = (tree, testID) => findNode(tree, (node) => node.props.testID === testID);
const sourceValue = (tree, label) => findNode(tree,
  (node) => node.props.accessibilityLabel?.startsWith(`${label}。`))?.props.accessibilityLabel;

test('panel mounting, foreground refresh and manual refresh never open authorization', async () => {
  const panel = panelHarness(async () => ({ ...nativeState, statusSource: 'native' }));
  panel.mount();
  await settle();
  assert.equal(panel.reads, 1);
  assert.equal(panel.primers.length, 0);
  panel.changeState('background');
  panel.changeState('active');
  await settle();
  assert.equal(panel.reads, 2);
  assert.equal(panel.primers.length, 0);

  const refresh = findAction(panel.render(), 'memory-sources-refresh');
  refresh.props.onPress();
  await settle();
  assert.equal(panel.reads, 3);
  assert.equal(panel.primers.length, 0);

  findAction(panel.render(), 'memory-sources-notification-settings').props.onPress();
  assert.equal(panel.primers.length, 1);
  assert.equal(panel.primers[0][0], 'notification_listener');
  assert.match(panel.primers[0][1].reasonOverride, /脱敏摘要.*上传/);
  assert.equal(panel.haptics, 2);
  panel.unmount();
  assert.equal(panel.listenerCount, 0);
});

test('an old native response cannot restore connected state after Settings revoked access', async () => {
  let resolveOldRead;
  const oldRead = new Promise((resolve) => { resolveOldRead = resolve; });
  let read = 0;
  const revoked = {
    settingsEnabled: false, serviceBound: false,
    recentCount: 0, replyableCount: 0, latestApp: null, latestPostedAt: null,
    statusSource: 'native',
  };
  const panel = panelHarness(() => ++read === 1 ? oldRead : Promise.resolve(revoked));
  panel.mount();
  panel.changeState('background');
  panel.changeState('active');
  await settle();
  assert.equal(sourceValue(panel.render(), 'Android 通知访问'), 'Android 通知访问。未授权');
  assert.equal(sourceValue(panel.render(), '通知监听服务'), '通知监听服务。未连接');

  resolveOldRead({ ...nativeState, statusSource: 'native' });
  await settle();
  assert.equal(sourceValue(panel.render(), 'Android 通知访问'), 'Android 通知访问。未授权');
  assert.equal(sourceValue(panel.render(), '通知监听服务'), '通知监听服务。未连接');
  assert.equal(panel.primers.length, 0);
  panel.unmount();
});

test('panel displays unknown statistics and real zeroes separately in both themes', async () => {
  for (const theme of ['light', 'dark']) {
    const unknown = await bridge({ hasNotificationAccess: async () => true }).getNotificationListenerState();
    const legacy = panelHarness(async () => unknown, { theme });
    legacy.mount();
    await settle();
    assert.equal(sourceValue(legacy.render(), 'Android 通知访问'), 'Android 通知访问。已授权');
    assert.equal(sourceValue(legacy.render(), '通知监听服务'), '通知监听服务。未知');
    assert.equal(sourceValue(legacy.render(), '近期接收数量'), '近期接收数量。未知');
    legacy.unmount();

    const empty = panelHarness(async () => ({
      ...nativeState, recentCount: 0, replyableCount: 0, latestPostedAt: null, statusSource: 'native',
    }), { theme });
    empty.mount();
    await settle();
    assert.equal(sourceValue(empty.render(), '近期接收数量'), '近期接收数量。0 条（原生缓存）');
    assert.match(sourceValue(empty.render(), '最近通知时间'), /当前缓存暂无记录/);
    assert.match(sourceValue(empty.render(), '短信收件箱'), /尚未实现/);
    empty.unmount();
  }
});

test('unsupported platforms offer no notification authorization action', async () => {
  for (const os of ['ios', 'web']) {
    const state = await bridge(null, os).getNotificationListenerState();
    const panel = panelHarness(async () => state, { os });
    panel.mount();
    await settle();
    assert.equal(findAction(panel.render(), 'memory-sources-notification-settings'), undefined);
    assert.match(sourceValue(panel.render(), 'Android 通知访问'), /当前平台不支持/);
    assert.equal(panel.primers.length, 0);
    panel.unmount();
  }
});
