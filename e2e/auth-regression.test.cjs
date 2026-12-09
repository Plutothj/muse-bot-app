const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the actual TypeScript modules with native storage/network adapters
// replaced. No device, backend credential, or extra test dependency is needed.
function loadModule(relativePath, mocks, globals = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require(name) {
      assert.ok(name in mocks, `Unexpected import: ${name}`);
      return mocks[name];
    },
    Headers, Request, Response, URL, FormData, AbortController,
    setTimeout, clearTimeout,
    console: { warn() {} },
    process: { env: {} },
    ...globals,
  }, { filename });
  return module.exports;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function authFixture(platform = 'android') {
  const read = deferred();
  let reads = 0;
  const auth = loadModule('src/services/authToken.ts', {
    'react-native': { Platform: { OS: platform } },
    'expo-secure-store': {
      getItemAsync() { reads += 1; return read.promise; },
      async setItemAsync() {},
      async deleteItemAsync() {},
    },
  });
  return { auth, read, reads: () => reads };
}

test('cold-start JSON, streaming, and binary requests wait for one token hydration', async () => {
  const fixture = authFixture();
  const calls = [];
  const http = loadModule('src/api/http.ts', {
    '@/src/services/authToken': fixture.auth,
    'expo/fetch': {
      async fetch(url, init) {
        calls.push({ url, init });
        return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      },
    },
  });
  const requests = [
    http.apiFetch('/v1/profile'),
    http.apiStream('/v1/chat/stream', { headers: new Headers({ 'X-Custom': 'stream' }), body: {} }),
    http.fetchWithAuth('/v1/tts', { headers: [['X-Custom', 'audio']] }),
  ];
  assert.equal(calls.length, 0);
  assert.equal(fixture.reads(), 1);
  fixture.read.resolve('  restored-token  ');
  await Promise.all(requests);
  assert.equal(calls.length, 3);
  for (const { init } of calls) assert.equal(init.headers.get('authorization'), 'Bearer restored-token');
  assert.equal(calls[1].init.headers.get('x-custom'), 'stream');
  assert.equal(calls[1].init.headers.get('accept'), 'text/event-stream');
  assert.equal(calls[2].init.headers.get('x-custom'), 'audio');
  await http.apiFetch('/v1/profile');
  assert.equal(fixture.reads(), 1);
});

test('a late SecureStore read cannot overwrite a saved or cleared token', async () => {
  for (const operation of ['save', 'clear']) {
    const { auth, read } = authFixture();
    const hydration = auth.loadAuthToken();
    if (operation === 'save') await auth.saveAuthToken('new-token');
    else await auth.clearAuthToken();
    read.resolve('stale-token');
    await hydration;
    assert.equal(await auth.loadAuthToken(), operation === 'save' ? 'new-token' : null);
  }
});

test('web keeps an explicitly entered token in memory across load calls', async () => {
  const { auth, reads } = authFixture('web');
  await auth.saveAuthToken('web-token');
  assert.equal(await auth.loadAuthToken(), 'web-token');
  assert.equal(reads(), 0);
});

test('401 reports setup instructions and validates candidate tokens explicitly', async () => {
  const { auth, read } = authFixture();
  read.resolve(null); // Fresh install has no SecureStore credential.
  const sentTokens = [];
  const http = loadModule('src/api/http.ts', {
    '@/src/services/authToken': auth,
    'expo/fetch': {
      async fetch(_url, init) {
        sentTokens.push(init.headers.get('authorization'));
        return new Response('{"error":"Unauthorized"}', { status: 401 });
      },
    },
  });
  await assert.rejects(http.apiFetch('/v1/profile'), (error) => {
    assert.equal(http.isAuthError(error), true);
    assert.match(error.message, /尚未配置访问令牌/);
    assert.match(error.message, /系统与诊断/);
    assert.doesNotMatch(error.message, /Unauthorized|\{"error"/);
    assert.equal(error.body.error, 'Unauthorized');
    return true;
  });
  await assert.rejects(http.apiFetch('/v1/agent/status', { token: 'candidate-token' }), /无效或已过期/);
  assert.deepEqual(sentTokens, [null, 'Bearer candidate-token']);
});

test('chat surfaces typed auth failures before the SDK and never substitutes a mock success', async () => {
  const { auth, read } = authFixture();
  read.resolve(null);
  const http = loadModule('src/api/http.ts', {
    '@/src/services/authToken': auth,
    'expo/fetch': { async fetch() { return new Response('{"error":"Unauthorized"}', { status: 401 }); } },
  });
  let intercepted = false;
  let mocked = false;
  const transportModule = loadModule('src/api/chatTransport.ts', {
    ai: { DefaultChatTransport: class { constructor(config) { this.config = config; } } },
    '@/src/ai/local/piiRedaction': { redactPII: (value) => value },
    '@/src/api/http': http,
    '@/src/services/diagnostics': { diagnostics: { error() {}, warn() {} } },
    '@/src/api/runControl': { forgetRunId() {}, rememberRunId() {} },
    '@/src/api/mockChatStream': { createMockChatResponse() { mocked = true; } },
    '@/src/components/a2ui/interceptA2UIStream': { interceptA2UIStream() { intercepted = true; } },
  }, { process: { env: { EXPO_PUBLIC_MOCK_CHAT: 'on' } } });
  const transport = transportModule.createMuseChatTransport('main');
  await assert.rejects(
    transport.config.fetch('/v1/chat/stream', { method: 'POST', body: '{"messages":[]}' }),
    (error) => error.status === 401 && /尚未配置访问令牌/.test(error.message),
  );
  assert.equal(intercepted, false);
  assert.equal(mocked, false);
});
