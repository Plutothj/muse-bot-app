const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

test('context upload serializes reasoning before HTTP, keeps receipts and new events across retry', async () => {
  let queue = [];
  let state = { events: [], snapshot: {}, sync: { pending: 0 } };
  const receipts = {};
  const calls = [];
  let failUpload = true;
  let releaseInference;
  const inference = new Promise((resolve) => { releaseInference = resolve; });
  const apiBodies = [];
  const sync = load('src/services/context/ContextSync.ts', {
    'react-native': { AppState: { currentState: 'active' } },
    '@/src/store/useContextStore': { useContextStore: {
      getState: () => state,
      setState: (update) => { state = { ...state, ...(typeof update === 'function' ? update(state) : update) }; },
    } },
    '@/src/store/useProactiveStore': { useProactiveStore: { getState: () => ({ receipts }) } },
    '@/src/db/contextQueue': {
      enqueueContextEvent: async (event) => { queue.push(event); },
      listContextEvents: async () => [...queue],
      removeContextEvents: async (ids) => { queue = queue.filter((event) => !ids.includes(event.eventId)); },
      markContextFailure: async () => { calls.push('retry'); },
    },
    './ProactiveCoordinator': {
      evaluateLocalProactivity: async (events) => {
        calls.push('reason');
        await inference;
        for (const event of events) receipts[event.eventId] ??= { owner: 'device', outcome: 'notify', deliveryId: event.eventId };
      },
      nextProactiveHeartbeat: () => null,
    },
    '@/src/api/http': { apiFetch: async (_path, options) => {
      calls.push('http');
      apiBodies.push(options.body);
      if (failUpload) throw new Error('offline');
      queue.push({ eventId: 'later', type: 'context.heartbeat', payload: {}, occurredAt: new Date().toISOString() });
      return { ok: true };
    } },
  });
  const sending = sync.recordContextEvent([{ eventId: 'one', type: 'activity.sedentary', payload: {}, occurredAt: new Date().toISOString() }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['reason']);
  await sync.flushContextEvents();
  assert.deepEqual(calls, ['reason']);
  releaseInference();
  await sending;
  assert.equal(queue.length, 1);
  assert.equal(apiBodies[0].events[0].payload.__localProactive.owner, 'device');
  failUpload = false;
  assert.equal((await sync.flushContextEvents()).sent, 1);
  assert.deepEqual(queue.map((event) => event.eventId), ['later']);
  assert.deepEqual(apiBodies[1].events[0].payload.__localProactive, apiBodies[0].events[0].payload.__localProactive);
});

function load(relativePath, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports, console, Date, JSON, setTimeout, clearTimeout,
    require(name) {
      if (name in mocks) return mocks[name];
      if (name === 'zod') return require('zod');
      throw new Error(`Unexpected import: ${name}`);
    },
  }, { filename });
  return module.exports;
}

const policy = load('src/services/context/proactivePolicy.ts');
const now = Date.parse('2026-12-09T15:00:00Z');
const proposal = {
  action: 'notify', reason: '现在可以提供一个低负担建议', topic: 'movement_break',
  title: '换个姿势？', body: '要不要起来走两步？', confidence: 0.9,
  evidenceIds: ['motion'], urgency: 'normal',
};
const input = {
  proposal, now, level: 'balanced', hidden: false, shadow: false, quiet: false,
  busy: false, background: false, notificationsGranted: true,
  evidenceIds: ['motion'], muted: [], deliveries: [],
};

test('balanced allows model-judged care, without an event-type rule', () => {
  assert.equal(policy.gateProposal(input).action, 'notify');
});
test('quiet time and busy states defer instead of losing the opportunity', () => {
  for (const patch of [{ quiet: true }, { busy: true }]) {
    const result = policy.gateProposal({ ...input, ...patch });
    assert.equal(result.action, 'defer');
    assert.equal(result.reviewAfterMinutes, 15);
  }
});
test('off, hidden, shadow, unknown evidence and muted topics cannot notify', () => {
  for (const patch of [
    { level: 'off' }, { hidden: true }, { shadow: true }, { evidenceIds: [] },
    { muted: ['movement_break'] },
  ]) assert.equal(policy.gateProposal({ ...input, ...patch }).action, 'silent');
});
test('daily attention budget and topic cooldown survive persisted history', () => {
  assert.equal(policy.gateProposal({ ...input, deliveries: [{ topic: 'movement_break', at: now - 1000, interrupt: false }] }).action, 'silent');
  const deliveries = Array.from({ length: 4 }, (_, index) => ({ topic: `topic-${index}`, at: now - 1000, interrupt: true }));
  assert.equal(policy.gateProposal({ ...input, deliveries }).action, 'feed');
});
test('model boundary normalizes malformed fields instead of trusting them', () => {
  const base = policy.parseProposal(JSON.stringify(proposal));
  assert.equal(base.action, 'notify');
  // Unknown keys are stripped, not copied into the decision.
  assert.equal('tool' in policy.parseProposal(JSON.stringify({ ...proposal, tool: 'send_email' })), false);
  // Unknown actions degrade to silence instead of executing.
  assert.equal(policy.parseProposal(JSON.stringify({ ...proposal, action: 'execute' })).action, 'silent');
  // Percent-style confidence 2 is read as 2%, never as certainty.
  assert.equal(policy.parseProposal(JSON.stringify({ ...proposal, confidence: 2 })).confidence, 0.02);
  assert.equal(policy.parseProposal(JSON.stringify({ ...proposal, confidence: 1.2 })).confidence, 1);
  // Empty evidence stays empty; the gate then silences the proposal.
  assert.deepEqual(policy.parseProposal(JSON.stringify({ ...proposal, evidenceIds: [] })).evidenceIds, []);
  // Deferral windows are clamped into the supported range.
  assert.equal(
    policy.parseProposal(JSON.stringify({ ...proposal, action: 'defer', reviewAfterMinutes: -1 })).reviewAfterMinutes,
    5,
  );
  assert.throws(() => policy.parseProposal('not json'));
});

const factsModule = load('src/services/context/proactiveFacts.ts', {
  '@/src/ai/local/piiRedaction': { redactPII: (value) => value },
});
function makeStore(initial) {
  let state = initial;
  return { getState: () => state, setState: (patch) => { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; } };
}
function runtime() {
  const context = makeStore({
    snapshot: {
      observedAt: { motion: new Date().toISOString() },
      permissions: { motion: true, postNotifications: true },
      motion: { currentActivity: 'stationary', activityConfidence: 'high', sedentaryMinutes: 110 },
      device: { audioOutput: 'speaker' }, calendarHint: {},
    },
    settings: { motion: true, hiddenMode: false, locationPrecision: 'off' },
    proactivity: 'balanced', quietHours: { enabled: false }, shadowMode: false, decisions: [],
  });
  const muse = makeStore({ messages: [], goals: [] });
  const memory = makeStore({ receipts: {}, pending: null, lastEvaluatedAt: 0, deliveries: [], feedback: [] });
  memory.setState({
    remember(ids, receipt) { memory.setState({ receipts: { ...memory.getState().receipts, ...Object.fromEntries(ids.map((id) => [id, receipt])) } }); },
    recordDelivery(entry) { memory.setState({ deliveries: [entry, ...memory.getState().deliveries] }); },
  });
  const prompts = [];
  const deliveries = [];
  const engine = {
    canRunLocalSLM: async () => ({ ok: true }),
    evaluateProactive: async (value) => { prompts.push(JSON.parse(value)); return { ...proposal }; },
  };
  const appState = { currentState: 'active' };
  const coordinator = load('src/services/context/ProactiveCoordinator.ts', {
    'react-native': { AppState: appState },
    '@/src/ai/local/localAIEngine': { localAIEngine: engine },
    '@/src/store/useContextStore': { useContextStore: context },
    '@/src/store/useMuseStore': { useMuseStore: muse },
    '@/src/store/useProactiveStore': { useProactiveStore: memory },
    './ContextEngine': { isQuietHours: (quiet) => quiet.enabled, envelope: (type, payload) => ({ type, payload }) },
    './deliverProactive': { deliverProactiveMessage: async (entry) => { deliveries.push(entry); return true; } },
    './proactiveFacts': factsModule,
    './proactivePolicy': policy,
  });
  const event = (id = 'motion-1') => ({ eventId: id, type: 'health.sedentary_alert', occurredAt: new Date().toISOString(), payload: {} });
  return { ...coordinator, context, muse, memory, prompts, deliveries, engine, appState, event };
}

test('real event path invokes local model once and remembers ownership on retry', async () => {
  const state = runtime();
  await state.evaluateLocalProactivity([state.event()]);
  await state.evaluateLocalProactivity([state.event()]);
  assert.equal(state.prompts.length, 1);
  assert.equal(state.deliveries.length, 1);
  assert.equal(state.memory.getState().receipts['motion-1'].outcome, 'notify');
});
test('deferred work stores no old body and rethinks fresh state after restart', async () => {
  const state = runtime();
  state.context.setState({ quietHours: { enabled: true } });
  await state.evaluateLocalProactivity([state.event()]);
  assert.equal(state.deliveries.length, 0);
  const pending = state.memory.getState().pending;
  assert.ok(pending.dueAt > Date.now());
  assert.equal(pending.body, undefined);
  state.memory.setState({ lastEvaluatedAt: 0, pending: { ...pending, dueAt: Date.now() - 1 } });
  state.context.setState({ quietHours: { enabled: false } });
  state.context.getState().snapshot.motion.currentActivity = 'walking';
  state.engine.evaluateProactive = async (value) => {
    state.prompts.push(JSON.parse(value));
    return { ...proposal, action: 'silent', reason: '已经在活动，不需要再提醒' };
  };
  assert.ok(state.nextProactiveHeartbeat());
  await state.evaluateLocalProactivity([{ ...state.event('review'), type: 'heartbeat.periodic' }]);
  assert.match(JSON.stringify(state.prompts.at(-1).facts), /walking/);
  assert.equal(state.deliveries.length, 0);
  assert.equal(state.memory.getState().pending, null);
});
test('off prevents inference; permission revocation during inference prevents delivery', async () => {
  const state = runtime();
  state.context.setState({ proactivity: 'off' });
  await state.evaluateLocalProactivity([state.event()]);
  assert.equal(state.prompts.length, 0);
  state.context.setState({ proactivity: 'balanced' });
  state.engine.evaluateProactive = async () => {
    state.context.getState().settings.motion = false;
    return proposal;
  };
  await state.evaluateLocalProactivity([state.event('second')]);
  assert.equal(state.deliveries.length, 0);
});
test('unavailable local model falls back to cloud even within compute cooldown', async () => {
  const state = runtime();
  state.engine.canRunLocalSLM = async () => ({ ok: false });
  for (const id of ['first', 'second']) await state.evaluateLocalProactivity([state.event(id)]);
  assert.equal(state.memory.getState().receipts.first, null);
  assert.equal(state.memory.getState().receipts.second, null);
  assert.equal(state.deliveries.length, 0);
});
test('background does not manufacture periodic wakes; active heartbeat is throttled', () => {
  const state = runtime();
  state.appState.currentState = 'background';
  assert.equal(state.nextProactiveHeartbeat(), null);
  state.appState.currentState = 'active';
  assert.ok(state.nextProactiveHeartbeat());
  state.memory.setState({ lastEvaluatedAt: Date.now() });
  assert.equal(state.nextProactiveHeartbeat(), null);
});
test('freshness is per sensor, not the battery/network snapshot timestamp', () => {
  const state = runtime();
  state.context.getState().snapshot.observedAt.motion = '2020-01-01T00:00:00Z';
  const facts = factsModule.buildProactiveFacts({ ...state.context.getState(), events: [], messages: [], goals: [], now: Date.now() });
  assert.equal(facts.length, 0);
});
test('Tier1 creates feed, Tier2 is idempotent including system notifications', async () => {
  const muse = makeStore({ feed: [], messages: [] });
  muse.setState({ addMessage: (message) => muse.setState({ messages: [...muse.getState().messages, message] }) });
  let alerts = 0;
  const delivery = load('src/services/context/deliverProactive.ts', {
    'expo-notifications': {}, 'expo-router': { router: {} }, 'react-native': { AppState: { currentState: 'active' } },
    '@/src/ai/local/piiRedaction': { restorePII: (value) => value },
    '@/src/components/notifications/InAppBanner': { showBanner: () => { alerts += 1; } },
    '@/src/services/notifications/present': { presentMuseNotification: async () => { alerts += 1; } },
    '@/src/store/useMuseStore': { useMuseStore: muse },
  });
  const decision = { eventId: 'feed', tier: 1, suppressed: false, title: '有空再看', body: '一条建议' };
  assert.equal(await delivery.deliverProactiveMessage({ decision }), true);
  assert.equal(muse.getState().feed.length, 1);
  assert.equal(alerts, 0);
  decision.eventId = 'chat'; decision.tier = 2;
  assert.equal(await delivery.deliverProactiveMessage({ decision }), true);
  assert.equal(await delivery.deliverProactiveMessage({ decision }), false);
  assert.equal(alerts, 1);
});
