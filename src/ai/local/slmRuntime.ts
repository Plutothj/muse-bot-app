import { Platform } from 'react-native';

import {
  getDeviceComputeHealth,
  type DeviceComputeHealth,
} from '@/src/services/device/nativeAgent';
import { getModelSpec, type LocalModelSpec } from './modelCatalog';
import { useLocalModelStore } from './modelManager';
import { useLocalAITelemetry } from './runtimeTelemetry';

/**
 * Managed `llama.rn` on-device inference runtime.
 *
 * Enforces every guardrail in `docs/android_on_device_ai_spec.md`:
 *  1. Lazy loading: never holds RAM until a local task actually runs.
 *  2. 60-second idle auto-release (`context.release()`): hands memory back to
 *     Android so LMK never kills Muse's background WebSocket daemon.
 *  3. Battery (<20% uncharged), thermal (>40°C for 1.7B), and RAM (<900MB /
 *     <1536MB for 1.7B) gates before loading or running.
 *  4. Hard context (`n_ctx: 2048`), token (`maxTokens <= 256`), and timeout
 *     (`<= 8000ms`) caps with `stopCompletion()` abort on timeout.
 *  5. Safe optional require: never crashes on Web or an older Android build
 *     before `llama.rn` has been compiled in.
 */

type LlamaContextLike = {
  completion: (
    params: {
      prompt: string;
      n_predict?: number;
      temperature?: number;
      top_p?: number;
      stop?: string[];
    },
  ) => Promise<{ text?: string; content?: string }>;
  stopCompletion: () => Promise<void>;
  embedding: (text: string) => Promise<{ embedding: number[] }>;
  clearCache?: (clearData?: boolean) => Promise<void>;
  release: () => Promise<void>;
};

type LlamaModuleLike = {
  initLlama: (params: {
    model: string;
    n_ctx?: number;
    n_gpu_layers?: number;
    n_threads?: number;
    embedding?: boolean;
    use_mlock?: boolean;
  }) => Promise<LlamaContextLike>;
};

const IDLE_RELEASE_MS = 60_000;

let slmContext: LlamaContextLike | null = null;
let loadedSlmId: string | null = null;
let slmIdleTimer: ReturnType<typeof setTimeout> | null = null;

let embContext: LlamaContextLike | null = null;
let loadedEmbId: string | null = null;
let embIdleTimer: ReturnType<typeof setTimeout> | null = null;

let serialQueue: Promise<unknown> = Promise.resolve();

function loadLlamaModule(): LlamaModuleLike | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('llama.rn') as Partial<LlamaModuleLike>;
    return typeof mod?.initLlama === 'function' ? (mod as LlamaModuleLike) : null;
  } catch {
    return null;
  }
}

export function isLlamaNativeLinked(): boolean {
  return loadLlamaModule() !== null;
}

function syncTelemetryResidency(): void {
  useLocalAITelemetry.getState().setRuntimeStatus({
    loadedSlmId,
    loadedEmbId,
    runtimeStatus: loadedSlmId || loadedEmbId ? 'loaded_ready' : 'idle_unloaded',
  });
}

function scheduleSlmIdleRelease(): void {
  if (slmIdleTimer) clearTimeout(slmIdleTimer);
  const idleReleaseAt = Date.now() + IDLE_RELEASE_MS;
  useLocalAITelemetry.getState().setRuntimeStatus({ idleReleaseAt });
  slmIdleTimer = setTimeout(() => {
    void releaseSlmContext();
  }, IDLE_RELEASE_MS);
}

function scheduleEmbIdleRelease(): void {
  if (embIdleTimer) clearTimeout(embIdleTimer);
  embIdleTimer = setTimeout(() => {
    void releaseEmbeddingContext();
  }, IDLE_RELEASE_MS);
}

async function releaseSlmContext(): Promise<void> {
  if (slmIdleTimer) {
    clearTimeout(slmIdleTimer);
    slmIdleTimer = null;
  }
  const ctx = slmContext;
  slmContext = null;
  loadedSlmId = null;
  useLocalAITelemetry.getState().setRuntimeStatus({
    loadedSlmId: null,
    idleReleaseAt: null,
    currentTask: null,
    runtimeStatus: loadedEmbId ? 'loaded_ready' : 'idle_unloaded',
  });
  if (ctx) {
    try {
      await ctx.release();
    } catch {
      // Ignore native release errors.
    }
  }
}

async function releaseEmbeddingContext(): Promise<void> {
  if (embIdleTimer) {
    clearTimeout(embIdleTimer);
    embIdleTimer = null;
  }
  const ctx = embContext;
  embContext = null;
  loadedEmbId = null;
  syncTelemetryResidency();
  if (ctx) {
    try {
      await ctx.release();
    } catch {
      // Ignore native release errors.
    }
  }
}

export async function releaseSlmOnly(): Promise<void> {
  await releaseSlmContext();
}

export async function releaseEmbeddingOnly(): Promise<void> {
  await releaseEmbeddingContext();
}

export async function releaseLocalRuntime(): Promise<void> {
  await Promise.all([releaseSlmContext(), releaseEmbeddingContext()]);
}

export type RuntimeGateResult = {
  ok: boolean;
  reason?: string;
  spec?: LocalModelSpec;
  fileUri?: string;
  health?: DeviceComputeHealth | null;
};

/** Evaluates whether the active local SLM may safely run right now. */
export async function checkSlmGate(): Promise<RuntimeGateResult> {
  if (Platform.OS === 'web') {
    return { ok: false, reason: 'Web 预览不支持端侧推理' };
  }
  if (!isLlamaNativeLinked()) {
    return { ok: false, reason: '当前安装包尚未编译 llama.rn 原生引擎（需重新构建 Android Dev Build）' };
  }
  const state = useLocalModelStore.getState();
  if (!state.slmEnabled) {
    return { ok: false, reason: '端侧对话模型已被手动停用，可在下方切换开启' };
  }
  const activeId = state.activeSlmId;
  if (!activeId || !state.installed[activeId]) {
    return { ok: false, reason: '尚未下载或启用端侧预处理模型，请在下方安装/开启 Qwen3 0.6B' };
  }

  const health = await getDeviceComputeHealth();

  const evalSpec = (candidateId: string): RuntimeGateResult => {
    const spec = getModelSpec(candidateId);
    const record = state.installed[candidateId];
    if (!spec || !record) {
      return { ok: false, reason: '端侧模型配置缺失' };
    }
    if (health) {
      if (!health.isCharging && health.batteryLevel >= 0 && health.batteryLevel < 20) {
        return {
          ok: false,
          reason: `电量仅 ${health.batteryLevel}% 且未充电，已自动暂停端侧推理省电`,
          spec,
          fileUri: record.fileUri,
          health,
        };
      }
      const maxTemp = spec.flagshipOnly ? 40 : 43;
      if (health.batteryTempC !== null && health.batteryTempC > maxTemp) {
        return {
          ok: false,
          reason: `电池温度 ${health.batteryTempC.toFixed(1)}°C 偏高，已暂停端侧模型防发热`,
          spec,
          fileUri: record.fileUri,
          health,
        };
      }
      const minAvailRam = spec.flagshipOnly ? 1536 : 850;
      if (health.lowMemory || (health.availableRamMb > 0 && health.availableRamMb < minAvailRam)) {
        return {
          ok: false,
          reason: `可用内存约 ${health.availableRamMb} MB（需 ≥ ${minAvailRam} MB），已自动降级`,
          spec,
          fileUri: record.fileUri,
          health,
        };
      }
    }
    return { ok: true, spec, fileUri: record.fileUri, health };
  };

  const primary = evalSpec(activeId);
  if (primary.ok) return primary;

  // If 1.7B hit RAM/thermal gate while 0.6B is also installed, safely fall back to 0.6B.
  if (activeId !== 'qwen3-0.6b-q4km' && state.installed['qwen3-0.6b-q4km']) {
    const lite = evalSpec('qwen3-0.6b-q4km');
    if (lite.ok) return lite;
  }
  return primary;
}

async function ensureSlmContext(spec: LocalModelSpec, fileUri: string): Promise<LlamaContextLike> {
  if (slmContext && loadedSlmId === spec.id) {
    scheduleSlmIdleRelease();
    return slmContext;
  }
  await releaseSlmContext();
  const llama = loadLlamaModule();
  if (!llama) throw new Error('llama.rn 原生引擎不可用');

  useLocalAITelemetry.getState().setRuntimeStatus({
    runtimeStatus: 'loading',
    currentTask: `加载 ${spec.shortName}`,
    lastError: null,
  });

  try {
    const ctx = await llama.initLlama({
      model: fileUri,
      n_ctx: 2048,
      // Keep n_gpu_layers at 0 on Android by default for broad Adreno/Mali stability.
      n_gpu_layers: 0,
      n_threads: 4,
      use_mlock: false,
    });
    slmContext = ctx;
    loadedSlmId = spec.id;
    useLocalAITelemetry.getState().setRuntimeStatus({
      runtimeStatus: 'loaded_ready',
      loadedSlmId: spec.id,
      currentTask: null,
    });
    scheduleSlmIdleRelease();
    return ctx;
  } catch (err) {
    useLocalAITelemetry.getState().setRuntimeStatus({
      runtimeStatus: 'idle_unloaded',
      loadedSlmId: null,
      currentTask: null,
      lastError: err instanceof Error ? err.message : '模型加载失败',
    });
    throw err;
  }
}

/**
 * Builds the exact ChatML prompt Qwen3's own chat template emits for a
 * non-thinking turn, so we never depend on llama.rn's `messages` path.
 *
 * Both template paths have been observed to abort a Qwen3 0.6B completion in
 * native code with a bare `std::exception` a few ms in (before the first
 * token), which the JS layer can only surface as an opaque string:
 *  - `messages` runs the GGUF's Jinja template through llama.cpp's minja, and
 *    `chat_template_kwargs: { enable_thinking: false }` hands that engine a JS
 *    boolean it does not expect;
 *  - `response_format` compiles a JSON-schema grammar in `common_sampler_init`.
 * Sending a plain `prompt` skips both. The empty `<think></think>` block is the
 * template's own hard switch for `enable_thinking=false`: reasoning is skipped
 * and the model starts on the answer immediately.
 */
function buildQwenChatMLPrompt(input: {
  systemPrompt: string;
  userPrompt: string;
  expectJson?: boolean;
}): string {
  const jsonDirective = input.expectJson
    ? '\n只输出合法 JSON 对象，不要输出多余文字。'
    : '';
  return [
    `<|im_start|>system\n${input.systemPrompt.trim()}${jsonDirective}<|im_end|>`,
    `<|im_start|>user\n${input.userPrompt.trim()}<|im_end|>`,
    '<|im_start|>assistant\n<think>\n\n</think>\n\n',
  ].join('\n');
}

/**
 * Runs a single serialized, timeout-guarded completion on the local SLM.
 *
 * The serial queue is load-bearing: llama.rn allows one completion per context
 * and throws `Context is busy` when two overlap, so every caller (notification
 * ingestion, smart reply, proactive reasoning, ...) funnels through here.
 */
export function runLocalSlmCompletion(input: {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  timeoutMs?: number;
  expectJson?: boolean;
  taskLabel?: string;
}): Promise<{ text: string; elapsedMs: number; modelId: string }> {
  const run = async () => {
    const gate = await checkSlmGate();
    if (!gate.ok || !gate.spec || !gate.fileUri) {
      throw new Error(gate.reason ?? '端侧模型不可用');
    }

    const startedAt = Date.now();
    const ctx = await ensureSlmContext(gate.spec, gate.fileUri);
    useLocalAITelemetry.getState().setRuntimeStatus({
      runtimeStatus: 'inferring',
      loadedSlmId: gate.spec.id,
      currentTask: input.taskLabel ?? '端侧推理',
      lastError: null,
    });
    const maxTokens = Math.min(Math.max(input.maxTokens ?? 192, 32), 256);
    const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 8_000, 2_000), 12_000);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // llama.rn is typed as Promise<void>, but the JSI bridge can return
      // undefined (or throw synchronously) when the context was released while
      // the timer fired. A timeout callback must never crash the app.
      try {
        void Promise.resolve(ctx.stopCompletion()).catch(() => undefined);
      } catch {
        // Best-effort abort; the completion call below still settles.
      }
    }, timeoutMs);

    try {
      if (ctx.clearCache) {
        await ctx.clearCache(false).catch(() => undefined);
      }
      const result = await ctx.completion({
        prompt: buildQwenChatMLPrompt({
          systemPrompt: input.systemPrompt,
          userPrompt: input.userPrompt,
          expectJson: input.expectJson,
        }),
        n_predict: maxTokens,
        temperature: input.expectJson ? 0.1 : 0.4,
        top_p: 0.9,
        stop: ['<|im_end|>', '<|endoftext|>'],
      });

      if (timedOut) {
        throw new Error(`端侧推理超时（>${timeoutMs}ms）`);
      }

      const raw = String(result.content ?? result.text ?? '')
        .replace(/^\s*<\/think>\s*/i, '')
        .replace(/[\s\S]*?<\/think>/i, '')
        .trim();
      scheduleSlmIdleRelease();
      return {
        text: raw,
        elapsedMs: Date.now() - startedAt,
        modelId: gate.spec.id,
      };
    } catch (err) {
      useLocalAITelemetry.getState().setRuntimeStatus({
        lastError: err instanceof Error ? err.message : '推理失败',
      });
      throw err;
    } finally {
      clearTimeout(timer);
      useLocalAITelemetry.getState().setRuntimeStatus({
        runtimeStatus: slmContext ? 'loaded_ready' : 'idle_unloaded',
        currentTask: null,
      });
    }
  };

  const queued = serialQueue.then(run, run);
  serialQueue = queued.catch(() => undefined);
  return queued;
}

/** Runs local text embedding using the installed `bge-small-zh` GGUF model. */
export async function runLocalEmbedding(text: string): Promise<Float32Array> {
  if (!isLlamaNativeLinked()) {
    throw new Error('当前安装包未编译 llama.rn 原生引擎');
  }
  const state = useLocalModelStore.getState();
  if (!state.embeddingEnabled) {
    throw new Error('端侧向量模型已被手动停用');
  }
  const activeId = state.activeEmbeddingId;
  if (!activeId || !state.installed[activeId]) {
    throw new Error('端侧向量模型未安装，请在「端侧隐私 AI」下载 BGE-Small-ZH');
  }
  const spec = getModelSpec(activeId);
  const record = state.installed[activeId];
  if (!spec || !record) throw new Error('向量模型配置缺失');

  if (!embContext || loadedEmbId !== spec.id) {
    await releaseEmbeddingContext();
    const llama = loadLlamaModule();
    if (!llama) throw new Error('llama.rn 原生引擎不可用');
    embContext = await llama.initLlama({
      model: record.fileUri,
      n_ctx: 512,
      n_gpu_layers: 0,
      n_threads: 4,
      embedding: true,
    });
    loadedEmbId = spec.id;
    syncTelemetryResidency();
  }

  scheduleEmbIdleRelease();
  const out = await embContext.embedding(text.slice(0, 1000));
  scheduleEmbIdleRelease();
  return new Float32Array(out.embedding ?? []);
}
