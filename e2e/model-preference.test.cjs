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
  vm.runInNewContext(
    code,
    {
      module,
      exports: module.exports,
      console,
      require(name) {
        assert.ok(name in mocks, `Unexpected import: ${name}`);
        return mocks[name];
      },
      ...globals,
    },
    { filename },
  );
  return module.exports;
}

const { resolveEffectiveModelPreference } = loadModule('src/api/models.ts', {
  '@/src/api/http': { apiFetch: async () => ({}) },
  '@/src/store/useMuseStore': { useMuseStore: { getState: () => ({}) } },
});

const models = [
  {
    id: 'tencent-tokenhub/hy4-flash',
    label: 'HY4 Flash',
    description: '',
    tier: 'fast',
    supportsThinking: true,
    supportsVision: true,
    costHint: '',
    isPreset: true,
  },
  {
    id: 'vendor/no-thinking-model',
    label: 'No Thinking',
    description: '',
    tier: 'standard',
    supportsThinking: false,
    supportsVision: false,
    costHint: '',
    isPreset: false,
  },
  {
    id: 'vendor/a-very-long-model-name',
    label: 'A Very Long Model Name',
    description: '',
    tier: 'heavy',
    supportsThinking: true,
    supportsVision: false,
    costHint: '',
    isPreset: false,
  },
];

const autoPreference = { mode: 'auto', modelId: null, thinkingLevel: 'medium' };

test('auto mode renders the Auto chip and supports thinking', () => {
  const result = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: autoPreference,
    threadModelOverrides: {},
  });
  assert.equal(result.chipLabel, 'Auto');
  assert.equal(result.supportsThinking, true);
  assert.equal(result.isThreadOverride, false);
  assert.equal(result.activeModelEntry, undefined);
});

test('manual mode uses the entry label and hides the default thinking badge', () => {
  const result = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: {
      mode: 'manual',
      modelId: 'tencent-tokenhub/hy4-flash',
      thinkingLevel: 'medium',
    },
    threadModelOverrides: {},
  });
  assert.equal(result.chipLabel, 'HY4 Flash');
  assert.equal(result.activeModelEntry?.id, 'tencent-tokenhub/hy4-flash');
  assert.equal(result.supportsThinking, true);
});

test('non-medium thinking levels are appended to the chip', () => {
  const result = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: {
      mode: 'manual',
      modelId: 'tencent-tokenhub/hy4-flash',
      thinkingLevel: 'high',
    },
    threadModelOverrides: {},
  });
  assert.equal(result.chipLabel, 'HY4 Flash · 高');
});

test('models without thinking support do not advertise a thinking level', () => {
  const result = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: {
      mode: 'manual',
      modelId: 'vendor/no-thinking-model',
      thinkingLevel: 'high',
    },
    threadModelOverrides: {},
  });
  assert.equal(result.supportsThinking, false);
  assert.equal(result.chipLabel, 'No Thinking');
});

test('a thread override wins over the global preference', () => {
  const result = resolveEffectiveModelPreference(
    {
      cloudModels: models,
      modelPreference: autoPreference,
      threadModelOverrides: {
        'side-1': {
          mode: 'manual',
          modelId: 'tencent-tokenhub/hy4-flash',
          thinkingLevel: 'low',
        },
      },
    },
    'side-1',
  );
  assert.equal(result.isThreadOverride, true);
  assert.equal(result.preference.thinkingLevel, 'low');
  assert.equal(result.chipLabel, 'HY4 Flash · 低');
});

test('long labels truncate and unknown ids fall back to the model tail', () => {
  const long = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: {
      mode: 'manual',
      modelId: 'vendor/a-very-long-model-name',
      thinkingLevel: 'medium',
    },
    threadModelOverrides: {},
  });
  assert.equal(long.chipLabel, 'A Very Long…');

  const unknown = resolveEffectiveModelPreference({
    cloudModels: models,
    modelPreference: {
      mode: 'manual',
      modelId: 'vendor/unknown-model',
      thinkingLevel: 'medium',
    },
    threadModelOverrides: {},
  });
  assert.equal(unknown.chipLabel, 'unknown-mod…');
  assert.equal(unknown.supportsThinking, true);
});
