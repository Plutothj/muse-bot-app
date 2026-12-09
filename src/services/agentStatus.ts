import { useEffect } from 'react';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { AgentStatus } from '@/src/types/muse';

export type AgentStatusPayload = AgentStatus & { updatedAt?: string };

/**
 * Agent state → orb expression.
 *
 * The emotion table has 42 entries across three groups (life / emotion / agent).
 * Only four were reachable, and two of those were semantically wrong: `40` is
 * 检索资料 ("searching sources"), not "working", and nothing represented
 * 输出回复 or 等待输入. Adding states is cheap — the renderer and the animation
 * table already support them — so the mapping now uses the entry whose
 * description matches what the agent is actually doing.
 */
const emotionByState: Record<AgentStatus['state'], string> = {
  // 02 待机放空: looks left and right, dwells on each side.
  idle: '02',
  // 30 思考中: ribbon orbits overhead, eyes travel upward.
  thinking: '30',
  // 39 输出回复: scans as tokens stream, matching the visible reply.
  working: '39',
  // 11 疑惑: head tilt + asymmetric eyes — unmistakable "needs you".
  waiting_approval: '11',
};

/**
 * Transient cues fired around a turn.
 *
 * `useMuseChat` drives the lifecycle: 接收任务 on submit, 任务完成 / 出错 when
 * the stream settles. Exporting them keeps the ids in one place instead of
 * scattering magic strings through the chat hook.
 */
export const EMOTION_CUES = {
  /** 31 接收任务 — a nod of acknowledgement when the turn is submitted. */
  taskAccepted: '31',
  /** 33 任务完成 — smile with confetti once the reply lands. */
  taskDone: '33',
  /** 34 出错 — red flash when the turn failed. */
  taskFailed: '34',
} as const;

export function emotionForState(state: AgentStatus['state']): string {
  return emotionByState[state] ?? '02';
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

    tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [intervalMs, enabled]);
}
