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

export function useAgentStatusPolling(intervalMs = 5000, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function tick() {
      const status = await fetchAgentStatus();
      if (!cancelled && status) {
        useMuseStore.setState({
          status: {
            state: status.state,
            statusText: status.statusText,
            activeTaskCount: status.activeTaskCount,
            pendingApprovalCount: status.pendingApprovalCount,
          },
        });
      }
    }

    tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [intervalMs, enabled]);
}
