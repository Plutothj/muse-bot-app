import { getModelSpec } from './modelCatalog';
import { useLocalModelStore } from './modelManager';
import { useLocalAITelemetry } from './runtimeTelemetry';
import { checkSlmGate, runLocalSlmCompletion } from './slmRuntime';

export type ComposerSuggestionMode = 'contextual' | 'follow_up';

export type ComposerSuggestionItem = {
  id: string;
  label: string;
  /** Text filled into or sent from the composer. Defaults to `label`. */
  prompt: string;
  mode: ComposerSuggestionMode;
  /** Whether tapping sends immediately (`follow_up`) or fills input (`contextual`). */
  sendImmediately: boolean;
  sourceTag?: 'health' | 'calendar' | 'clipboard' | 'time' | 'reply';
};

export type ContextualFactsInput = {
  hourOfDay: number;
  lastNightSleepHours?: number;
  sedentaryMinutes?: number;
  todaySteps?: number;
  nextEventTitle?: string;
  nextEventStartAt?: string;
  isInMeetingNow?: boolean;
  placeTag?: string;
  clipboardHint?: string | null;
  recentNoticeSummary?: string;
};

export type ApprovalRiskSummary = {
  plainSummary: string;
  riskFlags: string[];
  /** Independent local guardrail: blocks obvious prompt-injection leaks (OTP / password / bank). */
  localBlockRecommended: boolean;
  engine: 'l0' | 'slm';
  elapsedMs: number;
};

const CONTEXTUAL_CACHE_TTL_MS = 15 * 60_000;

let contextualCache: {
  fingerprint: string;
  createdAt: number;
  items: ComposerSuggestionItem[];
} | null = null;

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

function buildContextualFactsLines(input: ContextualFactsInput): {
  lines: string[];
  fingerprint: string;
} {
  const lines: string[] = [];
  const period =
    input.hourOfDay < 11
      ? '上午'
      : input.hourOfDay < 14
        ? '中午'
        : input.hourOfDay < 18
          ? '下午'
          : '晚上';
  lines.push(`当前时段：${period}（${input.hourOfDay}点）`);

  if (typeof input.lastNightSleepHours === 'number' && input.lastNightSleepHours > 0) {
    lines.push(`昨晚睡眠：${input.lastNightSleepHours.toFixed(1)}小时`);
  }
  if (typeof input.sedentaryMinutes === 'number' && input.sedentaryMinutes >= 60) {
    lines.push(`已连续久坐：${Math.round(input.sedentaryMinutes)}分钟`);
  }
  if (typeof input.todaySteps === 'number' && input.todaySteps > 0) {
    lines.push(`今日步数：${Math.round(input.todaySteps)}步`);
  }
  if (input.isInMeetingNow) {
    lines.push('当前正在开会');
  } else if (input.nextEventTitle) {
    lines.push(`下一场日程：${input.nextEventTitle}`);
  }
  if (input.clipboardHint) {
    lines.push(`剪贴板待处理：${input.clipboardHint.slice(0, 48)}`);
  }
  if (input.recentNoticeSummary) {
    lines.push(`最近重要通知：${input.recentNoticeSummary.slice(0, 64)}`);
  }

  // Coarse fingerprint so minor step increments do not re-trigger SLM.
  const coarseSteps = typeof input.todaySteps === 'number' ? Math.floor(input.todaySteps / 1500) : 0;
  const coarseSedentary =
    typeof input.sedentaryMinutes === 'number' ? Math.floor(input.sedentaryMinutes / 30) : 0;
  const fingerprint = [
    period,
    input.lastNightSleepHours ? Math.round(input.lastNightSleepHours) : '',
    coarseSedentary,
    coarseSteps,
    input.isInMeetingNow ? 'meet' : input.nextEventTitle ?? '',
    input.clipboardHint?.slice(0, 24) ?? '',
    input.recentNoticeSummary?.slice(0, 24) ?? '',
  ].join('|');

  return { lines, fingerprint };
}

function heuristicContextualPrompts(input: ContextualFactsInput): ComposerSuggestionItem[] {
  const items: ComposerSuggestionItem[] = [];

  if (input.clipboardHint) {
    items.push({
      id: 'ctx-clipboard',
      label: `处理剪贴板：${input.clipboardHint.slice(0, 12)}`,
      prompt: `帮我整理并处理刚才复制的内容：${input.clipboardHint}`,
      mode: 'contextual',
      sendImmediately: false,
      sourceTag: 'clipboard',
    });
  }

  if (typeof input.lastNightSleepHours === 'number' && input.lastNightSleepHours < 6.5 && input.hourOfDay < 15) {
    items.push({
      id: 'ctx-sleep',
      label: `昨晚只睡${input.lastNightSleepHours.toFixed(1)}h，轻量化今天安排`,
      prompt: `我昨晚只睡了 ${input.lastNightSleepHours.toFixed(1)} 小时，帮我把今天的安排轻量化并留出休息窗口`,
      mode: 'contextual',
      sendImmediately: true,
      sourceTag: 'health',
    });
  } else if (typeof input.sedentaryMinutes === 'number' && input.sedentaryMinutes >= 60) {
    items.push({
      id: 'ctx-sedentary',
      label: '给我一个3分钟肩颈拉伸',
      prompt: `我已经连续坐了 ${Math.round(input.sedentaryMinutes)} 分钟，给我一个 3 分钟工位拉伸动作`,
      mode: 'contextual',
      sendImmediately: true,
      sourceTag: 'health',
    });
  }

  if (input.nextEventTitle && !input.isInMeetingNow) {
    items.push({
      id: 'ctx-calendar',
      label: `准备下一场：${input.nextEventTitle.slice(0, 10)}`,
      prompt: `帮我快速梳理一下「${input.nextEventTitle}」的会前要点`,
      mode: 'contextual',
      sendImmediately: true,
      sourceTag: 'calendar',
    });
  }

  if (items.length < 3) {
    const defaults: Array<{ id: string; label: string; prompt: string }> =
      input.hourOfDay < 12
        ? [
            { id: 'ctx-morning-plan', label: '梳理今天最关键的3件事', prompt: '帮我梳理今天最关键的 3 件事并排一下优先级' },
            { id: 'ctx-morning-brief', label: '看看今天日程和提醒', prompt: '帮我汇总一下今天的日程和待办提醒' },
          ]
        : input.hourOfDay < 18
          ? [
              { id: 'ctx-afternoon-focus', label: '安排一段45分钟专注块', prompt: '帮我安排一段 45 分钟的深度专注时间，先拆解当前最重要的任务' },
              { id: 'ctx-quick-idea', label: '记一条新灵感', prompt: '帮我记一条灵感：' },
            ]
          : [
              { id: 'ctx-evening-recap', label: '复盘今天完成了什么', prompt: '帮我快速复盘一下今天完成的事情，并列出明天上午第一件事' },
              { id: 'ctx-tomorrow', label: '提前看明天的安排', prompt: '帮我看看明天有哪些重要日程需要提前准备' },
            ];

    for (const d of defaults) {
      if (items.length >= 3) break;
      items.push({
        ...d,
        mode: 'contextual',
        sendImmediately: !d.prompt.endsWith('：'),
        sourceTag: 'time',
      });
    }
  }

  return items.slice(0, 3);
}

/**
 * Generates 2-3 context-aware prompt pills for the empty / idle composer state.
 * Uses fingerprint + 15-minute cache to avoid redundant on-device SLM runs.
 */
export async function generateContextualPrompts(
  input: ContextualFactsInput,
  options: { forceRefresh?: boolean } = {},
): Promise<{ items: ComposerSuggestionItem[]; engine: 'cache' | 'l0' | 'slm'; elapsedMs: number }> {
  const started = Date.now();
  const { lines, fingerprint } = buildContextualFactsLines(input);

  if (
    !options.forceRefresh &&
    contextualCache &&
    contextualCache.fingerprint === fingerprint &&
    Date.now() - contextualCache.createdAt < CONTEXTUAL_CACHE_TTL_MS
  ) {
    return { items: contextualCache.items, engine: 'cache', elapsedMs: 0 };
  }

  const preprocessPrefs = useLocalModelStore.getState().preprocess;
  const gate = await checkSlmGate();

  if (preprocessPrefs.enableSmartReply && gate.ok) {
    try {
      const res = await runLocalSlmCompletion({
        systemPrompt:
          '你是私人助理输入框引导语生成器。根据用户当前状态，生成2到3条用户最可能想立刻点击发送的简短中文引导语（每条不超过15字，具体、口语化、不要空泛寒暄）。只输出JSON：{"prompts":["...","..."]}',
        userPrompt: lines.join('\n'),
        maxTokens: 96,
        timeoutMs: 4_500,
        expectJson: true,
        taskLabel: '空态引导语',
      });

      const parsed = parseJsonLoose<{ prompts?: unknown[] }>(res.text);
      const prompts = Array.isArray(parsed?.prompts)
        ? parsed.prompts
            .map((p) => String(p).replace(/^[0-9.、\-\s]+/, '').trim())
            .filter((p) => p.length >= 3 && p.length <= 22)
            .slice(0, 3)
        : [];

      if (prompts.length > 0) {
        const items: ComposerSuggestionItem[] = prompts.map((text, idx) => ({
          id: `ctx-slm-${idx}-${fingerprint.length}`,
          label: text,
          prompt: text,
          mode: 'contextual',
          sendImmediately: true,
          sourceTag: 'time',
        }));

        contextualCache = { fingerprint, createdAt: Date.now(), items };
        useLocalAITelemetry.getState().recordRunLog({
          taskKind: 'smart_reply',
          triggerSource: '输入框空态引导',
          engine: 'slm',
          modelId: res.modelId,
          modelName: res.modelId ? getModelSpec(res.modelId)?.shortName ?? res.modelId : undefined,
          elapsedMs: res.elapsedMs,
          status: 'ok',
          inputPreview: lines.join(' / ').slice(0, 72),
          outputPreview: prompts.join(' | ').slice(0, 72),
        });
        return { items, engine: 'slm', elapsedMs: res.elapsedMs };
      }
    } catch {
      // Fall through to deterministic L0 pills cleanly.
    }
  }

  const fallback = heuristicContextualPrompts(input);
  contextualCache = { fingerprint, createdAt: Date.now(), items: fallback };
  return { items: fallback, engine: 'l0', elapsedMs: Date.now() - started };
}

/**
 * Generates 2-3 one-tap follow-up pills right after the cloud agent finishes a reply.
 */
export async function generateFollowUpReplies(input: {
  lastUserText?: string;
  lastAgentText: string;
}): Promise<{ items: ComposerSuggestionItem[]; engine: 'l0' | 'slm'; elapsedMs: number }> {
  const started = Date.now();
  const agentSnippet = input.lastAgentText.replace(/\s+/g, ' ').trim().slice(0, 260);
  if (!agentSnippet) {
    return { items: [], engine: 'l0', elapsedMs: 0 };
  }

  const preprocessPrefs = useLocalModelStore.getState().preprocess;
  const gate = await checkSlmGate();

  if (preprocessPrefs.enableSmartReply && gate.ok) {
    try {
      const userContext = input.lastUserText
        ? `用户刚才说：${input.lastUserText.slice(0, 100)}\n助手刚回复：${agentSnippet}`
        : `助手刚回复：${agentSnippet}`;

      const res = await runLocalSlmCompletion({
        systemPrompt:
          '根据刚结束的对话，替用户生成2到3条最实用的下一步追问或确认指令（每条不超过14字，例如“直接帮我建个日程”“压缩成3句发微信”）。禁止客套话。只输出JSON：{"replies":["...","..."]}',
        userPrompt: userContext,
        maxTokens: 96,
        timeoutMs: 4_500,
        expectJson: true,
        taskLabel: '对话一键追问',
      });

      const parsed = parseJsonLoose<{ replies?: unknown[] }>(res.text);
      const replies = Array.isArray(parsed?.replies)
        ? parsed.replies
            .map((r) => String(r).replace(/^[0-9.、\-\s]+/, '').trim())
            .filter((r) => r.length >= 2 && r.length <= 18)
            .slice(0, 3)
        : [];

      if (replies.length > 0) {
        useLocalAITelemetry.getState().recordRunLog({
          taskKind: 'smart_reply',
          triggerSource: '对话一键追问',
          engine: 'slm',
          modelId: res.modelId,
          modelName: res.modelId ? getModelSpec(res.modelId)?.shortName ?? res.modelId : undefined,
          elapsedMs: res.elapsedMs,
          status: 'ok',
          inputPreview: agentSnippet.slice(0, 72),
          outputPreview: replies.join(' | ').slice(0, 72),
        });

        return {
          items: replies.map((text, idx) => ({
            id: `followup-slm-${idx}`,
            label: text,
            prompt: text,
            mode: 'follow_up',
            sendImmediately: true,
            sourceTag: 'reply',
          })),
          engine: 'slm',
          elapsedMs: res.elapsedMs,
        };
      }
    } catch {
      // Fall back to lightweight rule-based follow-ups below.
    }
  }

  const fallbackLabels =
    agentSnippet.length > 140
      ? ['精简成 3 条要点', '帮我转成待办', '继续展开细节']
      : ['帮我直接执行', '再给一个替代方案'];

  return {
    items: fallbackLabels.map((text, idx) => ({
      id: `followup-l0-${idx}`,
      label: text,
      prompt: text,
      mode: 'follow_up',
      sendImmediately: true,
      sourceTag: 'reply',
    })),
    engine: 'l0',
    elapsedMs: Date.now() - started,
  };
}

/**
 * Independent local risk translator + prompt-injection sanity check for HITL approvals.
 */
export async function summarizeApprovalRisk(input: {
  serviceName: string;
  title: string;
  riskLevel: 'low' | 'medium' | 'high';
  detailLines: string[];
}): Promise<ApprovalRiskSummary> {
  const started = Date.now();
  const combined = `${input.serviceName} ${input.title} ${input.detailLines.join(' ')}`;

  const riskFlags: string[] = [];
  if (/(验证码|OTP|登录码|verification code|动态口令)/i.test(combined)) {
    riskFlags.push('包含验证码/登录凭据');
  }
  if (/(转账|付款|支付|银行卡|密码|私钥|token)/i.test(combined)) {
    riskFlags.push('涉及资金或账户凭据');
  }
  if (/(删除|清空|永久|取消订阅|解绑)/i.test(combined)) {
    riskFlags.push('不可逆删除或解绑操作');
  }
  const localBlockRecommended = riskFlags.some((f) => f.includes('验证码'));

  const gate = await checkSlmGate();
  if (gate.ok) {
    try {
      const res = await runLocalSlmCompletion({
        systemPrompt:
          '把工具调用审批参数翻译成1句28字以内的中文大白话风险提示，说清“对谁/在哪个应用做什么”。只输出JSON：{"summary":"..."}',
        userPrompt: `应用：${input.serviceName}\n动作：${input.title}\n参数：${input.detailLines.join('；').slice(0, 220)}`,
        maxTokens: 72,
        timeoutMs: 3_500,
        expectJson: true,
        taskLabel: '审批风险翻译',
      });
      const parsed = parseJsonLoose<{ summary?: string }>(res.text);
      const summary = parsed?.summary?.trim();
      if (summary) {
        return {
          plainSummary: summary,
          riskFlags,
          localBlockRecommended,
          engine: 'slm',
          elapsedMs: res.elapsedMs,
        };
      }
    } catch {
      // Fallback to L0 summary.
    }
  }

  const fallbackSummary =
    input.detailLines[0]
      ? `将在「${input.serviceName}」执行：${input.title}（${input.detailLines[0].slice(0, 24)}）`
      : `将在「${input.serviceName}」执行：${input.title}`;

  return {
    plainSummary: fallbackSummary,
    riskFlags,
    localBlockRecommended,
    engine: 'l0',
    elapsedMs: Date.now() - started,
  };
}