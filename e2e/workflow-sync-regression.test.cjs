const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const reactQuery = require('@tanstack/react-query');

function loadModule(relativePath, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports, console,
    require(name) {
      assert.ok(name in mocks, `Unexpected import: ${name}`);
      return mocks[name];
    },
  }, { filename });
  return module.exports;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function queryFixture() {
  const queries = loadModule('src/api/queries.ts', {
    '@tanstack/react-query': reactQuery,
    '@/src/api/http': {
      apiFetch() { assert.fail('Regression tests must never call the backend'); },
      isAuthError: (error) => error?.status === 401 || error?.status === 403,
    },
  });
  const client = new reactQuery.QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  return { queries, client };
}

test('space refresh reaches subscribers and stops after unsubscribe', () => {
  const bus = loadModule('src/services/spaceRefresh.ts');
  let first = 0;
  let second = 0;
  const stopFirst = bus.subscribeSpaceRefresh(() => { first += 1; });
  const stopSecond = bus.subscribeSpaceRefresh(() => { second += 1; });
  bus.requestSpaceRefresh();
  assert.deepEqual([first, second], [1, 1]);
  stopFirst();
  bus.requestSpaceRefresh();
  assert.deepEqual([first, second], [1, 2]);
  stopSecond();
  bus.requestSpaceRefresh();
  assert.deepEqual([first, second], [1, 2]);
});

test('workflow refresh invalidates all output surfaces, including inactive detail queries', async () => {
  const { queries, client } = queryFixture();
  const keys = ['workflows', 'feed', 'library', 'activeRuns', 'auditLog', 'agentStatus'];
  for (const name of keys) {
    client.setQueryData(queries.queryKeys[name], [{ id: name }]);
    client.setQueryData([...queries.queryKeys[name], 'detail'], { id: `${name}-detail` });
  }
  client.setQueryData(queries.queryKeys.ideas, [{ id: 'unchanged-idea' }]);
  await queries.refreshWorkflowSurfaces(client);
  for (const name of keys) {
    assert.equal(client.getQueryState(queries.queryKeys[name]).isInvalidated, true, name);
    assert.equal(client.getQueryState([...queries.queryKeys[name], 'detail']).isInvalidated, true, `${name} detail`);
    assert.equal(client.getQueryCache().find({ queryKey: queries.queryKeys[name], exact: true }).isActive(), false);
  }
  assert.equal(client.getQueryState(queries.queryKeys.ideas).isInvalidated, false);
  client.clear();
});

function eventFixture() {
  const bus = loadModule('src/services/spaceRefresh.ts');
  const monitor = loadModule('src/services/workflowRuns.ts', {
    zustand: require('zustand'),
    '@/src/api/http': { apiFetch() { assert.fail('No backend'); }, isAuthError: () => false },
  });
  const writes = [];
  const order = [];
  const state = {
    messages: [], artifacts: [],
    workflows: [
      { id: 'morning', title: '晨间简报', enabled: true, lastRunStatus: 'success' },
      { id: 'other', title: '其他流程', enabled: false },
    ],
    setWorkflows(rows) { state.workflows = rows; order.push('state'); },
    addMessage(message) { state.messages.push(message); },
    addArtifact(artifact) { state.artifacts.push(artifact); },
  };
  const handle = loadModule('src/services/context/handleMuseEvent.ts', {
    'expo-router': { router: {} },
    'react-native': { AppState: { currentState: 'active' } },
    '@/src/components/a2ui/useA2UIStore': { useA2UIStore: {} },
    '@/src/ai/local/piiRedaction': { restorePII: (text) => text },
    '@/src/components/notifications/InAppBanner': { showBanner() {} },
    '@/src/store/useMuseStore': { useMuseStore: { getState: () => state } },
    '@/src/store/useProactiveStore': { useProactiveStore: { getState: () => ({ recordDelivery() {} }) } },
    './proactivePolicy': { normalizeTopic: (topic) => topic },
    '@/src/services/notifications/present': { dismissApprovalNotification() {}, presentMuseNotification() {} },
    '@/src/services/chatResume': { resumeMessage() {}, queueMissedReply() {} },
    '@/src/services/spaceRefresh': bus,
    '@/src/services/workflowRuns': monitor,
    '@/src/db/spaceCache': {
      async writeSpace(key, rows) { writes.push({ key, rows }); order.push('cache'); },
    },
    './deliverProactive': { presentApprovalNotification() {}, presentProactiveAlert() {} },
  });
  let refreshes = 0;
  bus.subscribeSpaceRefresh(() => { refreshes += 1; order.push('refresh'); });
  return { handle: handle.handleMuseEvent, state, monitor, writes, order, refreshes: () => refreshes };
}

test('workflow socket progress updates its row, persists it, and refreshes derived surfaces', () => {
  for (const status of ['running', 'success', 'failed', 'waiting_approval', 'cancelled']) {
    const fixture = eventFixture();
    const unrelated = fixture.state.workflows[1];
    const at = '2026-12-09T10:00:00.000Z';
    fixture.handle({ type: 'workflow_run', workflowId: 'morning', status, createdAt: at });
    assert.equal(fixture.state.workflows[0].lastRunStatus, status);
    assert.equal(fixture.state.workflows[0].lastRunAt, at);
    assert.equal(fixture.state.workflows[0].enabled, true);
    assert.equal(fixture.state.workflows[1], unrelated);
    assert.equal(fixture.writes.length, 1);
    assert.equal(fixture.writes[0].key, 'workflows');
    assert.equal(fixture.writes[0].rows, fixture.state.workflows);
    assert.equal(fixture.refreshes(), 1);
    assert.deepEqual(fixture.order, ['state', 'cache', 'refresh']);
  }
});

test('invalid workflow status or missing workflow id cannot mutate or persist state', () => {
  for (const event of [
    { workflowId: 'morning', status: 'done' },
    { workflowId: 'morning', status: '' },
    { workflowId: 'morning', status: { value: 'running' } },
    { status: 'success' },
  ]) {
    const fixture = eventFixture();
    const before = fixture.state.workflows;
    fixture.handle({ type: 'workflow_run', ...event });
    assert.equal(fixture.state.workflows, before);
    assert.equal(fixture.writes.length, 0);
    assert.equal(fixture.refreshes(), 0);
  }
});

test('terminal socket events release only the precisely matched accepted run', () => {
  const fixture = eventFixture();
  fixture.monitor.trackWorkflowRun({ workflowId: 'morning', runId: 'new-run', name: '晨间简报' });
  fixture.handle({ type: 'workflow_run', workflowId: 'morning', runId: 'previous-run', status: 'success' });
  assert.equal(fixture.monitor.useWorkflowRunsStore.getState().pending.morning.runId, 'new-run');
  fixture.handle({ type: 'workflow_run', workflowId: 'morning', runId: 'new-run', status: 'running' });
  assert.ok(fixture.monitor.useWorkflowRunsStore.getState().pending.morning);
  fixture.handle({ type: 'workflow_run', workflowId: 'morning', runId: 'new-run', status: 'success' });
  assert.equal(fixture.monitor.useWorkflowRunsStore.getState().pending.morning, undefined);
});

test('workflow result text appears alongside its metadata and deduplicates by message id', () => {
  const fixture = eventFixture();
  const event = {
    type: 'thread_message', threadId: 'main', messageId: 'workflow-result-1',
    parts: [
      { type: 'data-workflow-result', data: { workflowId: 'morning', runId: 'run-1' } },
      { type: 'text', text: '今日简报：下午有雨，出门记得带伞。' },
    ],
  };
  fixture.handle(event);
  fixture.handle(event);
  assert.equal(fixture.state.messages.length, 1);
  assert.equal(fixture.state.messages[0].id, 'workflow-result-1');
  assert.equal(fixture.state.messages[0].kind, 'text');
  assert.equal(fixture.state.messages[0].content, '今日简报：下午有雨，出门记得带伞。');
});

test('native artifact cards with accompanying text do not add a duplicate plain text bubble', () => {
  const fixture = eventFixture();
  fixture.handle({
    type: 'thread_message', threadId: 'main', messageId: 'artifact-result-1',
    parts: [
      { type: 'data-artifact-card', data: { id: 'expense-artifact', title: '开支看板' } },
      { type: 'text', text: '开支看板已生成' },
    ],
  });
  assert.equal(fixture.state.artifacts.length, 1);
  assert.equal(fixture.state.messages.length, 1);
  assert.equal(fixture.state.messages[0].kind, 'artifact_card');
});

function syncFixture() {
  const { queries, client } = queryFixture();
  const bus = loadModule('src/services/spaceRefresh.ts');
  const reads = new Map();
  const effects = [];
  const cleanups = [];
  const state = { ideas: [], goals: [], feed: [], artifacts: [], workflows: [], setSideChats() {} };
  const store = {
    getState: () => state,
    setState(patch) { Object.assign(state, patch); },
  };
  const hooks = { ...queries };
  for (const name of ['useFeedQuery', 'useGoalsQuery', 'useIdeasQuery', 'useLibraryQuery', 'useThreadsQuery', 'useWorkflowsQuery']) {
    hooks[name] = () => ({ data: undefined });
  }
  const sync = loadModule('src/services/useServerSpacesSync.ts', {
    '@tanstack/react-query': { useQueryClient: () => client, useQuery: () => ({ data: undefined }) },
    react: { useEffect(effect) { effects.push(effect); }, useMemo: (factory) => factory(), useRef: (value) => ({ current: value }) },
    '@/src/api/queries': hooks,
    '@/src/db/spaceCache': {
      readSpace(key) { const pending = deferred(); reads.set(key, pending); return pending.promise; },
      async writeSpace() {},
    },
    '@/src/store/useMuseStore': { useMuseStore: store },
    '@/src/services/spaceRefresh': bus,
    '@/src/services/workflowRuns': { useWorkflowRunsStore: (selector) => selector({ pending: {} }) },
    '@/src/services/toast': { showToast() {} },
  });
  sync.useServerSpacesSync();
  for (const effect of effects) {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  }
  return {
    state, client, queries, bus,
    async resolveCache(entries = {}) {
      for (const [key, pending] of reads) pending.resolve(entries[key] ?? null);
      // Native-adapter promises cross the VM realm; drain their completion
      // queue rather than assuming a fixed number of microtask turns.
      await new Promise(setImmediate);
    },
    cleanup() { cleanups.forEach((cleanup) => cleanup()); client.clear(); },
  };
}

test('slow SQLite cannot replace a newer socket workflow update', async () => {
  const fixture = syncFixture();
  const liveRows = [{ id: 'morning', lastRunStatus: 'success', lastRunAt: 'new' }];
  fixture.state.workflows = liveRows;
  await fixture.resolveCache({ workflows: [{ id: 'morning', lastRunStatus: 'running', lastRunAt: 'old' }] });
  assert.equal(fixture.state.workflows, liveRows);
  fixture.cleanup();
});

test('slow SQLite cannot restore deleted rows after an authoritative empty response', async () => {
  const fixture = syncFixture();
  fixture.client.setQueryData(fixture.queries.queryKeys.feed, []);
  fixture.client.setQueryData(fixture.queries.queryKeys.workflows, []);
  await fixture.resolveCache({ feed: [{ id: 'old-feed' }], workflows: [{ id: 'removed-workflow' }] });
  assert.equal(fixture.state.feed.length, 0);
  assert.equal(fixture.state.workflows.length, 0);
  fixture.cleanup();
});

test('cached spaces still hydrate when neither a live row nor a server response exists', async () => {
  const fixture = syncFixture();
  const cachedFeed = [{ id: 'offline-feed' }];
  const cachedWorkflows = [{ id: 'offline-workflow' }];
  await fixture.resolveCache({ feed: cachedFeed, workflows: cachedWorkflows });
  assert.equal(fixture.state.feed, cachedFeed);
  assert.equal(fixture.state.workflows, cachedWorkflows);
  fixture.cleanup();
});

test('mounted sync subscriber invalidates workflow outputs and unsubscribes on cleanup', async () => {
  const fixture = syncFixture();
  for (const name of ['workflows', 'feed', 'library', 'activeRuns', 'auditLog', 'agentStatus']) {
    fixture.client.setQueryData(fixture.queries.queryKeys[name], []);
  }
  fixture.bus.requestSpaceRefresh();
  assert.equal(fixture.client.getQueryState(fixture.queries.queryKeys.feed).isInvalidated, true);
  assert.equal(fixture.client.getQueryState(fixture.queries.queryKeys.activeRuns).isInvalidated, true);
  await fixture.resolveCache();
  fixture.cleanup();
  fixture.client.setQueryData(fixture.queries.queryKeys.feed, []);
  fixture.bus.requestSpaceRefresh();
  assert.equal(fixture.client.getQueryState(fixture.queries.queryKeys.feed).isInvalidated, false);
  fixture.client.clear();
});
