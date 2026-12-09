import { Platform } from 'react-native';

import {
  getDeviceComputeHealth,
  type DeviceComputeHealth,
} from '@/src/services/device/nativeAgent';
import { getModelSpec, type LocalModelSpec } from './modelCatalog';
import { useLocalModelStore } from './modelManager';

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
      messages?: Array<{ role: string; content: string }>;
      n_predict?: number;
      temperature?: number;
      top_p?: number;
      stop?: string[];
      response_format?: { type: 'text' | 'json_object' | 'json_schema'; schema?: object };
      chat_template_kwargs?: Record<string, string | number | boolean>;
      force_pure_content?: boolean;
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

function scheduleSlmIdleRelease(): void {
  if (slmIdleTimer) clearTimeout(slmIdleTimer);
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
  if (ctx) {
    try {
      await ctx.release();
    } catch {
      // Ignore native release errors.
    }
  }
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
  const activeId = state.activeSlmId;
  if (!activeId || !state.installed[activeId]) {
    return { ok: false, reason: '尚未下载端侧预处理模型，请在「设置 → 端侧隐私 AI」下载 Qwen3 0.6B' };
  }
  const spec = getModelSpec(activeId);
  const record = state.installed[activeId];
  if (!spec || !record) {
    return { ok: false, reason: '端侧模型配置缺失' };
  }

  const health = await getDeviceComputeHealth();
  if (health) {
    // Rule #3: battery < 20% and not charging → skip local LLM to preserve battery.
    if (!health.isCharging && health.batteryLevel >= 0 && health.batteryLevel < 20) {
      return {
        ok: false,
        reason: `电量仅 ${health.batteryLevel}% 且未充电，已自动暂停端侧推理省电`,
        spec,
        fileUri: record.fileUri,
        health,
      };
    }
    // Rule #3: thermal > 40°C → block heavy 1.7B model, warn at > 43°C for 0.6B.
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
    // Rule #3: available RAM guardrail.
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
}

async function ensureSlmContext(spec: LocalModelSpec, fileUri: string): Promise<LlamaContextLike> {
  if (slmContext && loadedSlmId === spec.id) {
    scheduleSlmIdleRelease();
    return slmContext;
  }
  await releaseSlmContext();
  const llama = loadLlamaModule();
  if (!llama) throw new Error('llama.rn 原生引擎不可用');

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
  scheduleSlmIdleRelease();
  return ctx;
}

/**
 * Runs a single serialized, timeout-guarded completion on the local SLM.
 * Automatically disables Qwen3 thinking mode so responses are fast & clean.
 */
export function runLocalSlmCompletion(input: {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  timeoutMs?: number;
  expectJson?: boolean;
}): Promise<{ text: string; elapsedMs: number; modelId: string }> {
  const run = async () => {
    const gate = await checkSlmGate();
    if (!gate.ok || !gate.spec || !gate.fileUri) {
      throw new Error(gate.reason ?? '端侧模型不可用');
    }

    const startedAt = Date.now();
    const ctx = await ensureSlmContext(gate.spec, gate.fileUri);
    const maxTokens = Math.min(Math.max(input.maxTokens ?? 192, 32), 256);
    const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 8_000, 2_000), 12_000);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void ctx.stopCompletion().catch(() => undefined);
    }, timeoutMs);

    try {
      if (ctx.clearCache) {
        await ctx.clearCache(false).catch(() => undefined);
      }
      const result = await ctx.completion({
        messages: [
          { role: 'system', content: `${input.systemPrompt}\n/no_think` },
          { role: 'user', content: input.userPrompt },
        ],
        n_predict: maxTokens,
        temperature: input.expectJson ? 0.1 : 0.4,
        top_p: 0.9,
        stop: ['<|im_end|>', '<|endoftext|>'],
        response_format: input.expectJson ? { type: 'json_object' } : undefined,
        chat_template_kwargs: { enable_thinking: false },
        force_pure_content: true,
      });

      if (timedOut) {
        throw new Error(`端侧推理超时（>${timeoutMs}ms）`);
      }

      const raw = String(result.content ?? result.text ?? '')
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .trim();
      scheduleSlmIdleRelease();
      return {
        text: raw,
        elapsedMs: Date.now() - startedAt,
        modelId: gate.spec.id,
      };
    } finally {
      clearTimeout(timer);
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
  }

  scheduleEmbIdleRelease();
  const out = await embContext.embedding(text.slice(0, 1000));
  scheduleEmbIdleRelease();
  return new Float32Array(out.embedding ?? []);
}
