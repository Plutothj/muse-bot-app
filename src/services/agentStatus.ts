import { useEffect } from 'react';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { AgentStatus } from '@/src/types/muse';

export type AgentStatusPayload = AgentStatus & { updatedAt?: string };

/**
 * Steady-state fallback: AgentRunState → grok-ball emotion id.
 *
 * The table has 32 entries; only the four steady states are mapped here. Tool
 * calls, composing, reconnects and transient cues are layered on top by
 * `resolveOrbEmotion` so the face reflects *what* the agent is doing instead of
 * only *that* it is busy.
 */
const emotionByState: Record<AgentStatus['state'], string> = {
  // 02 待机放空: glances left/right with a drifting gaze.
  idle: '02',
  // 30 思考中: upward gaze + a 3D rainbow halo orbiting the head.
  thinking: '30',
  // 39 输出回复: scan eyes pulsing with the streaming tokens.
  working: '39',
  // 11 疑惑: tilted head + asymmetric eyes — unmistakable "needs you".
  waiting_approval: '11',
};

/**
 * The full cue catalog. Every id maps 1:1 to an entry in `emotions.ts`.
 *
 * Call `useMuseStore.getState().pulseEmotion(EMOTION_CUES.<key>, durationMs)`
 * whenever a lifecycle, tool, or conversational milestone happens.
 */
export const EMOTION_CUES = {
  // --- Lifecycle (00–07) ---
  /** 00 睡眠 — night charging / long idle, floating Zzz. */
  sleeping: '00',
  /** 01 唤醒 — cold start or returning from the background. */
  wakingUp: '01',
  /** 02 待机放空 — default attentive idle. */
  idle: '02',
  /** 03 好奇 — a new topic or an unfamiliar attachment. */
  curious: '03',
  /** 05 加载苏醒 — socket reconnecting / boot initialisation. */
  bootInit: '05',
  /** 06 休眠 — low-power standby. */
  dormant: '06',
  /** 07 抖动唤醒 — woken by a wake word or urgent push. */
  joltWake: '07',

  // --- Emotional reactions (10–21) ---
  /** 10 开心 — praised, good news, a completed milestone. */
  happy: '10',
  /** 11 疑惑 — waiting for clarification or HITL approval. */
  curiousWait: '11',
  /** 12 失落 — empty result or a missed goal. */
  disappointed: '12',
  /** 13 惊讶 — unexpected finding or urgent anomaly. */
  surprised: '13',
  /** 14 害羞 — thanked or complimented. */
  shy: '14',
  /** 15 疲惫 — late-night nudge or critical battery. */
  tired: '15',
  /** 16 专注 — deep focus / reading a long document. */
  focused: '16',
  /** 19 满意 — user approved or confirmed the result. */
  satisfied: '19',
  /** 20 困惑 — ambiguous contact / several matches. */
  confused: '20',
  /** 21 生气 — repeated blocked action / playful triple-poke. */
  angry: '21',

  // --- Agent work states (30–41) ---
  /** 30 思考中 — reasoning under the rainbow halo. */
  thinking: '30',
  /** 31 接收任务 — acknowledgement nod on submit. */
  taskAccepted: '31',
  /** 32 处理中忙碌 — executing a sandbox / device action. */
  busyWorking: '32',
  /** 33 任务完成 — 360° spin + dual 3D ribbons + confetti. */
  taskDone: '33',
  /** 34 出错 — red-white alert flash. */
  taskFailed: '34',
  /** 35 等待输入 — composer focused or paused mid-speech. */
  waitingInput: '35',
  /** 36 联网加载 — parallel sub-agents or a remote API load. */
  networkLoading: '36',
  /** 37 复述回忆 — recalling long-term memory / profile. */
  recallingMemory: '37',
  /** 38 拒绝/受限 — emergency number blocked or policy refusal. */
  actionRejected: '38',
  /** 39 输出回复 — streaming text tokens. */
  streamingReply: '39',
  /** 40 检索资料 — web_search / Amap / knowledge lookup. */
  searching: '40',
  /** 41 停止终止 — the user manually aborted generation. */
  taskStopped: '41',
} as const;

export type EmotionCueKey = keyof typeof EMOTION_CUES;

export function emotionForState(state: AgentStatus['state']): string {
  return emotionByState[state] ?? EMOTION_CUES.idle;
}

/**
 * Maps an active tool name from `data-tool-progress` to the expression that
 * best describes it.
 *
 * The server's tool names are English snake_case; labels can be Chinese. Both
 * are matched because `syncLiveDataParts` falls back to the human label when a
 * tool name is missing.
 */
export function emotionForTool(
  toolName?: string | null,
  status: 'running' | 'done' | 'error' | 'rejected' = 'running',
): string {
  if (status === 'rejected') return EMOTION_CUES.actionRejected;
  if (status === 'error') return EMOTION_CUES.taskFailed;
  if (status === 'done') return EMOTION_CUES.streamingReply;

  const name = (toolName ?? '').toLowerCase();
  if (!name) return EMOTION_CUES.busyWorking;

  // Approval gate.
  if (name.includes('approval') || name.includes('审批') || name.includes('授权')) {
    return EMOTION_CUES.curiousWait;
  }

  // Search, contacts, location, knowledge, weather → 40 检索资料.
  if (
    name.includes('search') ||
    name.includes('knowledge') ||
    name.includes('location') ||
    name.includes('amap') ||
    name.includes('poi') ||
    name.includes('weather') ||
    name.includes('trip') ||
    name.includes('contact') ||
    name.includes('搜索') ||
    name.includes('检索') ||
    name.includes('知识') ||
    name.includes('位置') ||
    name.includes('地点') ||
    name.includes('天气') ||
    name.includes('路线') ||
    name.includes('行程') ||
    name.includes('联系')
  ) {
    return EMOTION_CUES.searching;
  }

  // Memory recall → 37 复述回忆.
  if (
    name.includes('memory') ||
    name.includes('profile') ||
    name.includes('recall') ||
    name.includes('goal') ||
    name.includes('记忆') ||
    name.includes('画像') ||
    name.includes('回忆') ||
    name.includes('目标')
  ) {
    return EMOTION_CUES.recallingMemory;
  }

  // Parallel plans / browser / remote network → 36 联网加载.
  if (
    name.includes('parallel') ||
    name.includes('plan') ||
    name.includes('browser') ||
    name.includes('fetch') ||
    name.includes('sandbox') ||
    name.includes('并行') ||
    name.includes('计划') ||
    name.includes('浏览器') ||
    name.includes('网页') ||
    name.includes('联网') ||
    name.includes('沙箱')
  ) {
    return EMOTION_CUES.networkLoading;
  }

  // Everything device-side (calendar, SMS, dialing, files) → 32 处理中忙碌.
  return EMOTION_CUES.busyWorking;
}

export type OrbLifecycleInput = {
  state: AgentStatus['state'];
  /** Active tool name while `data-tool-progress` is running. */
  activeTool?: string | null;
  /** True when the user is actively typing in the composer or holding the mic. */
  isUserComposing?: boolean;
  /** True while WebSocket / server connection is reconnecting. */
  isReconnecting?: boolean;
  /** True when charging late at night or the user has been idle for a while. */
  isSleepingContext?: boolean;
  /** Active transient emotion pulse from `useMuseStore`. */
  emotionPulse?: { id: string; until: number } | null;
};

/**
 * Single priority resolver for MuseHeader, the voice screen and the empty-state
 * hero:
 *   1. Active transient pulse (taskAccepted / taskDone / ...)
 *   2. Waiting approval (11)
 *   3. Reconnecting (05)
 *   4. Active tool call (40 / 37 / 36 / 32)
 *   5. Active thinking / streaming state (30 / 39)
 *   6. User composing / speaking (35)
 *   7. Night / long-idle sleep (00)
 *   8. Default idle (02)
 */
export function resolveOrbEmotion(input: OrbLifecycleInput): string {
  if (input.emotionPulse && input.emotionPulse.until > Date.now()) {
    return input.emotionPulse.id;
  }
  if (input.state === 'waiting_approval') {
    return EMOTION_CUES.curiousWait;
  }
  if (input.isReconnecting) {
    return EMOTION_CUES.bootInit;
  }
  if (input.activeTool && (input.state === 'thinking' || input.state === 'working')) {
    return emotionForTool(input.activeTool, 'running');
  }
  if (input.state === 'thinking' || input.state === 'working') {
    return emotionForState(input.state);
  }
  if (input.isUserComposing) {
    return EMOTION_CUES.waitingInput;
  }
  if (input.isSleepingContext) {
    return EMOTION_CUES.sleeping;
  }
  return EMOTION_CUES.idle;
}

/**
 * Optional parser for lightweight emotion hints embedded in assistant replies
 * (e.g. `[emotion:10]`). The server can add these without a new message kind;
 * the cue is applied and the tag is stripped from the visible text.
 */
export function extractEmotionTag(text: string): { emotionId: string | null; cleaned: string } {
  const match = text.match(/\[emotion:(\d{2})\]/);
  if (!match) return { emotionId: null, cleaned: text };
  return {
    emotionId: match[1],
    cleaned: text.replace(/\s*\[emotion:\d{2}\]\s*/g, '').trim(),
  };
}

export async function fetchAgentStatus(): Promise<AgentStatusPayload | null> {
  try {
    return await apiFetch<AgentStatusPayload>('/v1/agent/status');
  } catch {
    return null;
  }
}

/**
 * Turns this device is driving right now.
 *
 * While one is in flight the header already shows a live state (`thinking` /
 * `working`, written by `useMuseChat`). A poll response that left the server
 * before the run started must not snap the dot back to idle mid-answer.
 */
let localRuns = 0;

export function beginLocalAgentRun(): void {
  localRuns += 1;
}

export function endLocalAgentRun(): void {
  localRuns = Math.max(0, localRuns - 1);
}

function applyServerStatus(status: AgentStatusPayload): void {
  useMuseStore.setState({
    status: {
      state: status.state,
      statusText: status.statusText,
      activeTaskCount: status.activeTaskCount,
      pendingApprovalCount: status.pendingApprovalCount,
    },
  });
}

/** Pulls the authoritative snapshot now, e.g. right after a turn ends. */
export async function refreshAgentStatus(): Promise<void> {
  if (localRuns > 0) return;
  const status = await fetchAgentStatus();
  if (status && localRuns === 0) applyServerStatus(status);
}

/**
 * Poll is only a fallback for work this device did not start (cron jobs,
 * workflows, another device). Live chat turns update the store themselves.
 */
export function useAgentStatusPolling(intervalMs = 5000, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function tick() {
      if (cancelled || localRuns > 0) return;
      const status = await fetchAgentStatus();
      if (!cancelled && status && localRuns === 0) applyServerStatus(status);
    }

    void tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [intervalMs, enabled]);
}
