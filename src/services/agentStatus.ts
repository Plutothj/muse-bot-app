import { useEffect } from 'react';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { AgentStatus } from '@/src/types/muse';

export type AgentStatusPayload = AgentStatus & { updatedAt?: string };

/**
 * Agent state → orb expression.
 *
 * These ids are deliberately the *visually distinct* end of the 42-entry table.
 * The original mapping used 30/32/35, whose faces differ only by a few viewBox
 * units of eye offset — at 38px that reads as one unchanging expression. 40
 * scans, 11 tilts its head, 33 smiles, 34 turns red.
 */
const emotionByState: Record<AgentStatus['state'], string> = {
  idle: '02',
  // 30 carries the ribbon orbit, which — now that it actually spins — is the
  // clearest "thinking" tell at header size. 40 scans fast, 11 tilts the head.
  thinking: '30',
  working: '40',
  waiting_approval: '11',
};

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
