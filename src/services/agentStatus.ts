import { useEffect } from 'react';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { AgentStatus } from '@/src/types/muse';

export type AgentStatusPayload = AgentStatus & { updatedAt?: string };

const emotionByState: Record<AgentStatus['state'], string> = {
  idle: '02',
  thinking: '30',
  working: '32',
  waiting_approval: '35',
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
