const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function loadModule(relativePath, mocks, globals = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports, console,
    require(name) { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; },
    ...globals,
  }, { filename });
  return module.exports;
}

function fixture() {
  let now = 1_000_000;
  let response = { runs: [] };
  const calls = [];
  const monitor = loadModule('src/services/workflowRuns.ts', {
    zustand: require('zustand'),
    '@/src/api/http': {
      isAuthError: (error) => error?.status === 401 || error?.status === 403,
      async apiFetch(url, options) {
        calls.push({ url, options });
        if (response instanceof Error) throw response;
        if (typeof response === 'function') return response(url);
        return response;
      },
    },
  }, { Date: class extends Date { static now() { return now; } } });
  return {
    monitor, calls,
    respond(next) { response = next; },
    advance(ms) { now += ms; },
    track(workflowId = 'morning', runId = 'accepted-id') {
      monitor.trackWorkflowRun({ workflowId, runId, name: '晨间简报' });
    },
    check() { return monitor.checkWorkflowRuns(Object.values(monitor.useWorkflowRunsStore.getState().pending)); },
  };
}

test('one synchronous lock spans request submission and accepted-run monitoring', () => {
  const { monitor } = fixture();
  assert.equal(monitor.beginWorkflowRunRequest('morning'), true);
  assert.equal(monitor.beginWorkflowRunRequest('morning'), false);
  monitor.trackWorkflowRun({ workflowId: 'morning', runId: 'real-server-id', name: '晨间简报' });
  monitor.finishWorkflowRunRequest('morning');
  assert.equal(monitor.beginWorkflowRunRequest('morning'), false);
  assert.equal(monitor.releaseWorkflowRun('morning', 'a-previous-run'), false);
  assert.equal(monitor.releaseWorkflowRun('morning', 'real-server-id'), true);
  assert.equal(monitor.beginWorkflowRunRequest('morning'), true);
  monitor.finishWorkflowRunRequest('morning');
  assert.equal(monitor.useWorkflowRunsStore.getState().starting.morning, undefined);
  assert.throws(() => monitor.trackWorkflowRun({ workflowId: 'morning', runId: '', name: '晨间简报' }), /运行编号/);
});

test('an accepted run remains monitored when the first response contains only a previous success', async () => {
  const current = fixture();
  current.track();
  current.respond({ runs: [{ id: 'previous-id', status: 'success' }] });
  const absent = await current.check();
  assert.equal(absent[0].outcome, 'pending');
  assert.equal(current.monitor.settleWorkflowRunChecks(absent).refresh, false);
  assert.ok(current.monitor.useWorkflowRunsStore.getState().pending.morning);
  for (const status of ['running', 'waiting_approval', 'unknown']) {
    current.respond({ runs: [{ id: 'accepted-id', status }] });
    assert.equal((await current.check())[0].outcome, 'pending');
  }
  current.respond({ runs: [{ id: 'accepted-id', status: 'success' }] });
  const terminal = current.monitor.settleWorkflowRunChecks(await current.check());
  assert.equal(terminal.refresh, true);
  assert.equal(current.monitor.useWorkflowRunsStore.getState().pending.morning, undefined);
  assert.equal(current.calls[0].url, '/v1/workflows/morning/runs');
});

test('transient failures keep the run pending; another workflow can still finish', async () => {
  const current = fixture();
  current.track('morning', 'morning-run');
  current.track('evening', 'evening-run');
  current.respond((url) => {
    if (url.includes('morning')) throw new Error('temporary network failure');
    return { runs: [{ id: 'evening-run', status: 'failed' }] };
  });
  const outcome = current.monitor.settleWorkflowRunChecks(await current.check());
  assert.equal(outcome.refresh, true);
  assert.equal(outcome.notices.length, 0);
  assert.ok(current.monitor.useWorkflowRunsStore.getState().pending.morning);
  assert.equal(current.monitor.useWorkflowRunsStore.getState().pending.evening, undefined);
});

test('401 and 403 stop only local monitoring and show settings instructions once', async () => {
  for (const status of [401, 403]) {
    const current = fixture();
    current.track();
    current.respond(Object.assign(new Error('auth failed'), { status }));
    const checks = await current.check();
    const result = current.monitor.settleWorkflowRunChecks(checks);
    assert.equal(result.refresh, false);
    assert.equal(result.notices.length, 1);
    assert.match(result.notices[0], /设置 → 系统与诊断 → 服务器/);
    assert.equal(current.monitor.useWorkflowRunsStore.getState().pending.morning, undefined);
    assert.equal(current.monitor.settleWorkflowRunChecks(checks).notices.length, 0);
  }
});

test('monitoring expires after ten minutes without inventing a terminal state', async () => {
  const current = fixture();
  current.track();
  current.advance(current.monitor.WORKFLOW_RUN_MONITOR_MS - 500);
  await current.check();
  assert.equal(current.calls[0].options.timeoutMs, 500);
  current.advance(500);
  const result = current.monitor.settleWorkflowRunChecks(await current.check());
  assert.equal(current.calls.length, 1, 'expired runs must not issue another request');
  assert.equal(result.refresh, false);
  assert.match(result.notices[0], /超过10分钟/);
  assert.match(result.notices[0], /可能仍在执行/);
  assert.equal(current.monitor.useWorkflowRunsStore.getState().pending.morning, undefined);
});

test('a late result from an older monitor cannot release a newly accepted run', () => {
  const current = fixture();
  current.track('morning', 'old-id');
  current.monitor.releaseWorkflowRun('morning', 'old-id');
  current.track('morning', 'new-id');
  const result = current.monitor.settleWorkflowRunChecks([
    { workflowId: 'morning', runId: 'old-id', outcome: 'terminal' },
  ]);
  assert.equal(result.refresh, false);
  assert.equal(current.monitor.useWorkflowRunsStore.getState().pending.morning.runId, 'new-id');
});

test('the single global query polls accepted ids and refreshes surfaces on an exact terminal result', async () => {
  const current = fixture();
  current.track();
  const configs = [];
  const effects = [];
  const notices = [];
  let queryData;
  let refreshes = 0;
  const queries = { refreshWorkflowSurfaces: async () => { refreshes += 1; } };
  for (const name of ['useFeedQuery', 'useGoalsQuery', 'useIdeasQuery', 'useLibraryQuery', 'useThreadsQuery', 'useWorkflowsQuery']) {
    queries[name] = () => ({ data: undefined });
  }
  const state = { ideas: [], goals: [], feed: [], artifacts: [], workflows: [] };
  const sync = loadModule('src/services/useServerSpacesSync.ts', {
    '@tanstack/react-query': {
      useQueryClient: () => ({}),
      useQuery(config) { configs.push(config); return { data: queryData }; },
    },
    react: { useEffect(effect) { effects.push(effect); }, useMemo: (factory) => factory(), useRef: (value) => ({ current: value }) },
    '@/src/api/queries': queries,
    '@/src/db/spaceCache': { async readSpace() { return null; }, async writeSpace() {} },
    '@/src/store/useMuseStore': { useMuseStore: { getState: () => state } },
    '@/src/services/spaceRefresh': { subscribeSpaceRefresh: () => () => {} },
    '@/src/services/workflowRuns': {
      ...current.monitor,
      useWorkflowRunsStore: (select) => select(current.monitor.useWorkflowRunsStore.getState()),
    },
    '@/src/services/toast': { showToast(message) { notices.push(message); } },
  });
  function render() {
    effects.length = 0;
    sync.useServerSpacesSync(true);
    for (const effect of effects) effect();
  }
  render();
  assert.equal(configs[0].enabled, true);
  assert.equal(configs[0].refetchInterval, 4000);
  assert.equal(configs[0].queryKey[1], 'accepted-id');
  current.respond({ runs: [{ id: 'previous-id', status: 'success' }] });
  queryData = await configs[0].queryFn({ signal: new AbortController().signal });
  render();
  assert.equal(refreshes, 0);
  assert.ok(current.monitor.useWorkflowRunsStore.getState().pending.morning);
  current.respond({ runs: [{ id: 'accepted-id', status: 'success' }] });
  queryData = await configs[1].queryFn({ signal: new AbortController().signal });
  render();
  assert.equal(refreshes, 1);
  render();
  assert.equal(configs.at(-1).enabled, false);
  assert.equal(notices.length, 0);
});
