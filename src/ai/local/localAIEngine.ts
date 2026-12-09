import { recognizeTextFromUri } from '@/src/services/device/nativeAgent';

import { extractL0, type L0Extraction } from './l0Extractors';
import { redactPII } from './piiRedaction';

/**
 * Unified local-AI entry point from `android_on_device_ai_spec.md`.
 *
 * Phase 1 has no on-device LLM or embedding model: `localAIEngine` covers the L0
 * rules and ML Kit OCR, and reports the missing L1/L2 capabilities honestly so
 * callers can fall back to the cloud instead of believing a model is installed.
 * Business code must depend on this interface, not on a specific engine.
 */

export type LocalTaskKind =
  | 'notification_extract'
  | 'idea_triage'
  | 'pii_redact'
  | 'smart_reply'
  | 'chat_title'
  | 'offline_qa';

export interface LocalExecutionPolicy {
  preferLocal: boolean;
  /** Pure-local privacy mode sets this to false. */
  allowCloudFallback: boolean;
  maxTokens: number;
  timeoutMs: number;
}

export interface LocalAIEngine {
  /** RAM, battery, thermal and model-download gate for the L2 SLM. */
  canRunLocalSLM(): Promise<{ ok: boolean; reason?: string }>;
  /** L1: local Chinese OCR (ML Kit). */
  extractTextFromImage(imageUri: string): Promise<string>;
  /** L1: local embeddings (Phase 2; not installed yet). */
  embedText(text: string): Promise<Float32Array>;
  /** L0/L2 structured extraction. */
  runStructuredTask<T>(
    kind: LocalTaskKind,
    input: string,
    policy?: Partial<LocalExecutionPolicy>,
  ): Promise<{ data: T; executedOn: 'local' | 'cloud' }>;
  /** Releases native inference memory; no-op until the SLM exists. */
  releaseModel(): Promise<void>;
}

export class LocalTaskUnsupportedError extends Error {
  constructor(kind: LocalTaskKind) {
    super(`本地引擎尚未支持任务：${kind}`);
    this.name = 'LocalTaskUnsupportedError';
  }
}

const DEFAULT_POLICY: LocalExecutionPolicy = {
  preferLocal: true,
  allowCloudFallback: true,
  maxTokens: 256,
  timeoutMs: 8_000,
};

/**
 * Phase-1 engine: L0 rules + ML Kit OCR.
 *
 * `runStructuredTask` only answers the two task kinds the rules can handle. The
 * rest throw `LocalTaskUnsupportedError`; the caller must decide whether to
 * fall back to the cloud. Pretending to run an SLM here would make the privacy
 * boundary lie about where data went.
 */
export const localAIEngine: LocalAIEngine = {
  async canRunLocalSLM() {
    return { ok: false, reason: '端侧 LLM 未安装（Phase 3）' };
  },

  async extractTextFromImage(imageUri: string) {
    const result = await recognizeTextFromUri(imageUri);
    if (!result.ok) throw new Error(result.message ?? '本地 OCR 失败');
    return result.text ?? '';
  },

  async embedText() {
    throw new Error('端侧向量模型未启用（Phase 2）');
  },

  async runStructuredTask<T>(
    kind: LocalTaskKind,
    input: string,
    policy?: Partial<LocalExecutionPolicy>,
  ): Promise<{ data: T; executedOn: 'local' | 'cloud' }> {
    const effective = { ...DEFAULT_POLICY, ...policy };

    if (kind === 'notification_extract') {
      const data: L0Extraction = extractL0({ text: input });
      return { data: data as T, executedOn: 'local' };
    }
    if (kind === 'pii_redact') {
      return { data: redactPII(input) as T, executedOn: 'local' };
    }

    if (!effective.preferLocal) {
      throw new LocalTaskUnsupportedError(kind);
    }
    throw new LocalTaskUnsupportedError(kind);
  },

  async releaseModel() {
    // No resident model in Phase 1; the OCR recognizer is created and closed per
    // call in Kotlin.
  },
};

/** Alias used by feature-gated callers. */
export const l0LocalAIEngine = localAIEngine;
