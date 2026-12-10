import { recognizeTextFromUri } from '@/src/services/device/nativeAgent';
import { parseProposal, PROACTIVE_SYSTEM_PROMPT, type ProactiveProposal } from '@/src/services/context/proactivePolicy';

import { extractL0, type L0Extraction } from './l0Extractors';
import { getModelSpec } from './modelCatalog';
import { useLocalModelStore } from './modelManager';
import { redactPII } from './piiRedaction';
import { useLocalAITelemetry } from './runtimeTelemetry';
import { enqueueSlmTask } from './slmTaskQueue';
import {
  checkSlmGate,
  releaseLocalRuntime,
  runLocalEmbedding,
  runLocalSlmCompletion,
} from './slmRuntime';

/**
 * Unified local-AI entry point from `docs/android_on_device_ai_spec.md`.
 *
 * Implements the 3 local layers of the compute funnel:
 *  - L0 (<2ms): deterministic regex rules (`l0Extractors`, `piiRedaction`)
 *  - L1 (20–150ms): Android ML Kit Chinese OCR + local BGE-Small-ZH embeddings
 *  - L2 (300ms–2s): Qwen3 0.6B / 1.7B GGUF via `llama.rn` with strict RAM,
 *    battery, thermal, 8s timeout, and 60s idle auto-release guardrails.
 */

export type LocalTaskKind =
  | 'notification_extract'
  | 'idea_triage'
  | 'pii_redact'
  | 'smart_reply'
  | 'chat_title'
  | 'offline_qa'
  | 'proactive_reasoning';

export interface LocalExecutionPolicy {
  preferLocal: boolean;
  /** Pure-local privacy mode sets this to false. */
  allowCloudFallback: boolean;
  maxTokens: number;
  timeoutMs: number;
  /** Human-readable caller label recorded in runtime telemetry logs. */
  triggerSource?: string;
}

export type IdeaTriageResult = {
  title: string;
  category: 'daily' | 'productivity' | 'finance' | 'health' | 'shopping';
  dueHint?: string;
  tags: string[];
};

export interface LocalAIEngine {
  evaluateProactive(input: string): Promise<ProactiveProposal>;
  /** RAM, battery, thermal and model-download gate for the L2 SLM. */
  canRunLocalSLM(): Promise<{ ok: boolean; reason?: string; modelId?: string }>;
  /** L1: local Chinese OCR (ML Kit). */
  extractTextFromImage(imageUri: string): Promise<string>;
  /** L1: local Chinese semantic embedding (`bge-small-zh`). */
  embedText(text: string): Promise<Float32Array>;
  /** L0/L2 structured extraction & preprocessing. */
  runStructuredTask<T>(
    kind: LocalTaskKind,
    input: string,
    policy?: Partial<LocalExecutionPolicy>,
  ): Promise<{ data: T; executedOn: 'local' | 'cloud'; engine?: 'l0' | 'slm'; elapsedMs?: number }>;
  /** Releases native inference memory immediately. */
  releaseModel(): Promise<void>;
}

export class LocalTaskUnsupportedError extends Error {
  constructor(kind: LocalTaskKind, detail?: string) {
    super(detail ? `本地引擎暂不支持 ${kind}：${detail}` : `本地引擎尚未支持任务：${kind}`);
    this.name = 'LocalTaskUnsupportedError';
  }
}

const DEFAULT_POLICY: LocalExecutionPolicy = {
  preferLocal: true,
  allowCloudFallback: true,
  maxTokens: 220,
  timeoutMs: 8_000,
};

function parseJsonLoose<T>(raw: string): T | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Deterministic fallback for `idea_triage` when SLM isn't installed yet. */
function heuristicIdeaTriage(text: string): IdeaTriageResult {
  const trimmed = text.trim();
  const title = trimmed.split(/[，,。；;\n]/)[0]?.slice(0, 20) || trimmed.slice(0, 20) || '新灵感';
  let category: IdeaTriageResult['category'] = 'productivity';
  if (/(买|下单|比价|快递|购物车|血压计|清单)/.test(trimmed)) category = 'shopping';
  else if (/(账单|报销|预算|理财|还款|房贷|花销|工资)/.test(trimmed)) category = 'finance';
  else if (/(跑步|健身|体检|睡眠|血压|喝水|医院|药)/.test(trimmed)) category = 'health';
  else if (/(回家|晚饭|天气|洗衣服|超市|打扫|周末)/.test(trimmed)) category = 'daily';

  const dueMatch = trimmed.match(/(今天|明天|后天|本周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}月\d{1,2}[日号])/);
  const tags: string[] = [];
  if (dueMatch) tags.push('有时限');
  if (category === 'shopping') tags.push('采购');
  if (category === 'finance') tags.push('财务');
  if (category === 'health') tags.push('健康');
  if (tags.length === 0) tags.push('待处理');

  return {
    title,
    category,
    dueHint: dueMatch?.[1],
    tags,
  };
}

/** Deterministic fallback for short conversation titles (<= 8 Chinese chars). */
function heuristicChatTitle(text: string): string {
  const cleaned = text
    .replace(/^(帮我|请问|麻烦|能不能|可以|想要|想问一下|我想)\s*/, '')
    .replace(/[？?！!。，,\s]+/g, '')
    .trim();
  return (cleaned.slice(0, 8) || '新对话');
}

function previewText(value: unknown): string {
  const str = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return str.replace(/\s+/g, ' ').trim().slice(0, 72);
}

function logRun(input: {
  kind: LocalTaskKind | 'embedding';
  triggerSource?: string;
  engine: 'slm' | 'embedding' | 'l0' | 'error' | 'skipped';
  modelId?: string;
  elapsedMs: number;
  status: 'ok' | 'fallback' | 'error' | 'skipped';
  inputText: string;
  outputValue: unknown;
  reason?: string;
}) {
  const modelName = input.modelId ? getModelSpec(input.modelId)?.shortName ?? input.modelId : undefined;
  useLocalAITelemetry.getState().recordRunLog({
    taskKind: input.kind,
    triggerSource: input.triggerSource ?? '系统任务',
    engine: input.engine,
    modelId: input.modelId,
    modelName,
    elapsedMs: input.elapsedMs,
    status: input.status,
    inputPreview: previewText(input.inputText),
    outputPreview: previewText(input.outputValue),
    reason: input.reason,
  });
}

export const localAIEngine: LocalAIEngine = {
  async evaluateProactive(input) {
    const started = Date.now();
    try {
      const result = await enqueueSlmTask({
        priority: 'P2',
        label: '主动关心判断',
        run: () =>
          runLocalSlmCompletion({
            systemPrompt: PROACTIVE_SYSTEM_PROMPT,
            userPrompt: input,
            maxTokens: 256,
            timeoutMs: 8_000,
            expectJson: true,
            taskLabel: '主动关心判断',
          }),
      });
      const proposal = parseProposal(result.text);
      logRun({ kind: 'proactive_reasoning', engine: 'slm', status: 'ok',
        elapsedMs: Date.now() - started, inputText: '已授权的本地事实摘要',
        outputValue: proposal.action, triggerSource: '感知/复评' });
      return proposal;
    } catch (error) {
      logRun({ kind: 'proactive_reasoning', engine: 'error', status: 'fallback',
        elapsedMs: Date.now() - started, inputText: '已授权的本地事实摘要',
        outputValue: '交给云端重新判断', triggerSource: '感知/复评',
        reason: error instanceof Error ? error.message : '主动判断失败' });
      throw error;
    }
  },
  async canRunLocalSLM() {
    const gate = await checkSlmGate();
    return {
      ok: gate.ok,
      reason: gate.reason,
      modelId: gate.spec?.id,
    };
  },

  async extractTextFromImage(imageUri: string) {
    const result = await recognizeTextFromUri(imageUri);
    if (!result.ok) throw new Error(result.message ?? '本地 OCR 失败');
    return result.text ?? '';
  },

  async embedText(text: string) {
    const started = Date.now();
    try {
      const vec = await runLocalEmbedding(text);
      logRun({
        kind: 'embedding',
        triggerSource: '语义向量',
        engine: 'embedding',
        modelId: useLocalModelStore.getState().activeEmbeddingId ?? undefined,
        elapsedMs: Date.now() - started,
        status: 'ok',
        inputText: text,
        outputValue: `${vec.length} 维向量`,
      });
      return vec;
    } catch (error) {
      logRun({
        kind: 'embedding',
        triggerSource: '语义向量',
        engine: 'error',
        elapsedMs: Date.now() - started,
        status: 'error',
        inputText: text,
        outputValue: '',
        reason: error instanceof Error ? error.message : '向量推理失败',
      });
      throw error;
    }
  },

  async runStructuredTask<T>(
    kind: LocalTaskKind,
    input: string,
    policy?: Partial<LocalExecutionPolicy>,
  ): Promise<{ data: T; executedOn: 'local' | 'cloud'; engine?: 'l0' | 'slm'; elapsedMs?: number }> {
    const effective = { ...DEFAULT_POLICY, ...policy };
    const started = Date.now();
    const preprocessPrefs = useLocalModelStore.getState().preprocess;
    const triggerSource = effective.triggerSource ?? '端侧任务';

    // 1. Notification extraction: L0 regex first (<2ms), L2 SLM fallback for
    //    non-standard notifications (e.g. "明天十点评审改到302会议室").
    if (kind === 'notification_extract') {
      const l0: L0Extraction = extractL0({ text: input });
      if (l0.category !== 'other' && l0.category !== 'chat') {
        const elapsedMs = Date.now() - started;
        logRun({ kind, triggerSource, engine: 'l0', elapsedMs, status: 'ok', inputText: input, outputValue: l0 });
        return { data: l0 as T, executedOn: 'local', engine: 'l0', elapsedMs };
      }
      if (
        effective.preferLocal &&
        preprocessPrefs.enableNotificationPreprocess &&
        input.trim().length >= 8
      ) {
        const gate = await checkSlmGate();
        if (gate.ok) {
          try {
            const res = await enqueueSlmTask({
              priority: 'P2',
              label: '通知提取',
              run: () =>
                runLocalSlmCompletion({
                  systemPrompt:
                    '你是手机端通知结构化预处理助手。只输出一个严格 JSON 对象，字段：{"category":"otp|parcel|bill|flight|promo|chat|other","importance":"high|normal|low","promotional":boolean,"title":string,"code"?:string,"amount"?:string,"merchant"?:string,"flight"?:string,"address"?:string}。广告营销标记 promo+promotional=true；会议变更/预约/重要通知标 high 或 normal。',
                  userPrompt: input.slice(0, 500),
                  maxTokens: Math.min(effective.maxTokens, 160),
                  timeoutMs: effective.timeoutMs,
                  expectJson: true,
                  taskLabel: '通知提取',
                }),
            });
            const parsed = parseJsonLoose<Partial<L0Extraction>>(res.text);
            if (parsed && parsed.category) {
              const merged: L0Extraction = {
                category: parsed.category,
                importance: parsed.importance ?? 'normal',
                promotional: Boolean(parsed.promotional),
                title: parsed.title ?? l0.title,
                code: parsed.code ?? l0.code,
                amount: parsed.amount ?? l0.amount,
                merchant: parsed.merchant ?? l0.merchant,
                flight: parsed.flight ?? l0.flight,
                address: parsed.address ?? l0.address,
              };
              logRun({
                kind,
                triggerSource,
                engine: 'slm',
                modelId: res.modelId,
                elapsedMs: res.elapsedMs,
                status: 'ok',
                inputText: input,
                outputValue: merged,
              });
              return {
                data: merged as T,
                executedOn: 'local',
                engine: 'slm',
                elapsedMs: res.elapsedMs,
              };
            }
          } catch (err) {
            logRun({
              kind,
              triggerSource,
              engine: 'l0',
              elapsedMs: Date.now() - started,
              status: 'fallback',
              inputText: input,
              outputValue: l0,
              reason: err instanceof Error ? err.message : 'SLM 降级到 L0',
            });
            return { data: l0 as T, executedOn: 'local', engine: 'l0', elapsedMs: Date.now() - started };
          }
        } else {
          logRun({
            kind,
            triggerSource,
            engine: 'l0',
            elapsedMs: Date.now() - started,
            status: 'fallback',
            inputText: input,
            outputValue: l0,
            reason: gate.reason,
          });
          return { data: l0 as T, executedOn: 'local', engine: 'l0', elapsedMs: Date.now() - started };
        }
      }
      const elapsedMs = Date.now() - started;
      logRun({ kind, triggerSource, engine: 'l0', elapsedMs, status: 'ok', inputText: input, outputValue: l0 });
      return { data: l0 as T, executedOn: 'local', engine: 'l0', elapsedMs };
    }

    // 2. PII shield: deterministic L0 rules always run first (<2ms).
    if (kind === 'pii_redact') {
      const redacted = redactPII(input);
      return {
        data: redacted as T,
        executedOn: 'local',
        engine: 'l0',
        elapsedMs: Date.now() - started,
      };
    }

    // 3. Idea auto-triage: local SLM JSON extraction with fast heuristic fallback.
    if (kind === 'idea_triage') {
      let fallbackReason: string | undefined;
      if (effective.preferLocal && preprocessPrefs.enableIdeaTriage) {
        const gate = await checkSlmGate();
        if (gate.ok) {
          try {
            const res = await enqueueSlmTask({
              priority: 'P2',
              label: '灵感归类',
              run: () =>
                runLocalSlmCompletion({
                  systemPrompt:
                    '你是本地灵感速记整理员。把用户一句话整理为严格 JSON：{"title":"不超过16字标题","category":"daily|productivity|finance|health|shopping","dueHint":"可选截止时间词","tags":["标签1","标签2"]}。',
                  userPrompt: input.slice(0, 400),
                  maxTokens: 140,
                  timeoutMs: effective.timeoutMs,
                  expectJson: true,
                  taskLabel: '灵感归类',
                }),
            });
            const parsed = parseJsonLoose<Partial<IdeaTriageResult>>(res.text);
            if (parsed?.title && parsed?.category) {
              const out = {
                title: String(parsed.title).slice(0, 24),
                category: parsed.category,
                dueHint: parsed.dueHint,
                tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 3).map(String) : [],
              };
              logRun({
                kind,
                triggerSource,
                engine: 'slm',
                modelId: res.modelId,
                elapsedMs: res.elapsedMs,
                status: 'ok',
                inputText: input,
                outputValue: out,
              });
              return {
                data: out as T,
                executedOn: 'local',
                engine: 'slm',
                elapsedMs: res.elapsedMs,
              };
            }
          } catch (err) {
            fallbackReason = err instanceof Error ? err.message : 'SLM 解析失败';
          }
        } else {
          fallbackReason = gate.reason;
        }
      }
      const heuristic = heuristicIdeaTriage(input);
      const elapsedMs = Date.now() - started;
      logRun({
        kind,
        triggerSource,
        engine: 'l0',
        elapsedMs,
        status: fallbackReason ? 'fallback' : 'ok',
        inputText: input,
        outputValue: heuristic,
        reason: fallbackReason,
      });
      return {
        data: heuristic as T,
        executedOn: 'local',
        engine: 'l0',
        elapsedMs,
      };
    }

    // 4. Short Chinese chat title (<= 8 chars) with zero cloud tokens.
    if (kind === 'chat_title') {
      let fallbackReason: string | undefined;
      if (effective.preferLocal && preprocessPrefs.enableAutoTitle) {
        const gate = await checkSlmGate();
        if (gate.ok) {
          try {
            const res = await enqueueSlmTask({
              priority: 'P2',
              label: '对话命名',
              run: () =>
                runLocalSlmCompletion({
                  systemPrompt:
                    '给这段对话起一个不超过8个中文字的极简标题。只输出JSON：{"title":"..."}，不要标点。',
                  userPrompt: input.slice(0, 400),
                  maxTokens: 48,
                  timeoutMs: Math.min(effective.timeoutMs, 5_000),
                  expectJson: true,
                  taskLabel: '对话命名',
                }),
            });
            const parsed = parseJsonLoose<{ title?: string }>(res.text);
            const title = parsed?.title?.trim().slice(0, 10);
            if (title) {
              logRun({
                kind,
                triggerSource,
                engine: 'slm',
                modelId: res.modelId,
                elapsedMs: res.elapsedMs,
                status: 'ok',
                inputText: input,
                outputValue: title,
              });
              return {
                data: title as T,
                executedOn: 'local',
                engine: 'slm',
                elapsedMs: res.elapsedMs,
              };
            }
          } catch (err) {
            fallbackReason = err instanceof Error ? err.message : 'SLM 生成失败';
          }
        } else {
          fallbackReason = gate.reason;
        }
      }
      const heuristic = heuristicChatTitle(input);
      const elapsedMs = Date.now() - started;
      logRun({
        kind,
        triggerSource,
        engine: 'l0',
        elapsedMs,
        status: fallbackReason ? 'fallback' : 'ok',
        inputText: input,
        outputValue: heuristic,
        reason: fallbackReason,
      });
      return {
        data: heuristic as T,
        executedOn: 'local',
        engine: 'l0',
        elapsedMs,
      };
    }

    // 5. Smart reply drafts (2-3 short natural Chinese replies).
    if (kind === 'smart_reply') {
      let fallbackReason: string | undefined;
      const gate = await checkSlmGate();
      if (effective.preferLocal && preprocessPrefs.enableSmartReply && gate.ok) {
        try {
          const res = await enqueueSlmTask({
            priority: 'P2',
            label: '快捷回复',
            run: () =>
              runLocalSlmCompletion({
                systemPrompt:
                  '针对收到的消息生成2到3条极简自然的中文口语回复草稿（每条不超过14字）。只输出JSON：{"replies":["...","..."]}',
                userPrompt: input.slice(0, 300),
                maxTokens: 100,
                timeoutMs: Math.min(effective.timeoutMs, 5_000),
                expectJson: true,
                taskLabel: '快捷回复',
              }),
          });
          const parsed = parseJsonLoose<{ replies?: unknown[] }>(res.text);
          if (Array.isArray(parsed?.replies) && parsed.replies.length > 0) {
            const replies = parsed.replies.slice(0, 3).map((r) => String(r).trim()).filter(Boolean);
            logRun({
              kind,
              triggerSource,
              engine: 'slm',
              modelId: res.modelId,
              elapsedMs: res.elapsedMs,
              status: 'ok',
              inputText: input,
              outputValue: replies,
            });
            return {
              data: replies as T,
              executedOn: 'local',
              engine: 'slm',
              elapsedMs: res.elapsedMs,
            };
          }
        } catch (err) {
          fallbackReason = err instanceof Error ? err.message : 'SLM 生成失败';
        }
      } else {
        fallbackReason = gate.reason;
      }
      const fallback = ['好的，收到', '我稍后回复你', '现在不太方便，晚点联系'];
      const elapsedMs = Date.now() - started;
      logRun({
        kind,
        triggerSource,
        engine: 'l0',
        elapsedMs,
        status: fallbackReason ? 'fallback' : 'ok',
        inputText: input,
        outputValue: fallback,
        reason: fallbackReason,
      });
      return {
        data: fallback as T,
        executedOn: 'local',
        engine: 'l0',
        elapsedMs,
      };
    }

    // 6. Offline QA / private local-only response.
    if (kind === 'offline_qa') {
      const gate = await checkSlmGate();
      if (!gate.ok) {
        logRun({
          kind,
          triggerSource,
          engine: 'skipped',
          elapsedMs: Date.now() - started,
          status: 'skipped',
          inputText: input,
          outputValue: '',
          reason: gate.reason,
        });
        throw new LocalTaskUnsupportedError(kind, gate.reason);
      }
      try {
        const res = await enqueueSlmTask({
          priority: 'P0',
          label: '离线问答',
          run: () =>
            runLocalSlmCompletion({
              systemPrompt:
                '你是 Muse 手机端本地离线助手（纯本机运行，数据不上传云端）。请用简洁温和的中文直接回答用户问题，不超过120字。',
              userPrompt: input.slice(0, 800),
              maxTokens: Math.min(effective.maxTokens, 220),
              timeoutMs: effective.timeoutMs,
              expectJson: false,
              taskLabel: '离线问答',
            }),
        });
        logRun({
          kind,
          triggerSource,
          engine: 'slm',
          modelId: res.modelId,
          elapsedMs: res.elapsedMs,
          status: 'ok',
          inputText: input,
          outputValue: res.text,
        });
        return {
          data: res.text as T,
          executedOn: 'local',
          engine: 'slm',
          elapsedMs: res.elapsedMs,
        };
      } catch (err) {
        logRun({
          kind,
          triggerSource,
          engine: 'error',
          elapsedMs: Date.now() - started,
          status: 'error',
          inputText: input,
          outputValue: '',
          reason: err instanceof Error ? err.message : '离线问答失败',
        });
        throw err;
      }
    }

    throw new LocalTaskUnsupportedError(kind);
  },

  async releaseModel() {
    await releaseLocalRuntime();
  },
};

/** Alias used by feature-gated callers. */
export const l0LocalAIEngine = localAIEngine;
