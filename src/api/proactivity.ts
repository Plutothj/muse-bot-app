import { apiFetch } from '@/src/api/http';
import type { ProactivityLevel, QuietHours } from '@/src/types/context';

export type BrainRunTrace = {
  id: string;
  triggerKind: string;
  triggerSummary: string;
  toolsUsed: string[];
  action: string;
  urgency: string;
  confidence: number;
  dedupTopic?: string;
  reasoning: string;
  title?: string;
  message?: string;
  outcome: string;
  elapsedMs: number;
  estimatedCostCny: number;
  createdAt: string;
};

export type BrainRunsResponse = {
  runs: BrainRunTrace[];
  budget: {
    dateKey: string;
    interruptions: number;
    limit: number;
    exhausted: boolean;
    proactiveDraftApprovals: number;
    draftApprovalLimit: number;
    draftApprovalsExhausted: boolean;
  };
  usage: {
    proactiveCostCny: number;
    proactiveBudgetCny: number;
    proactivePercentUsed: number;
    proactivePaused: boolean;
  };
  settings: {
    level: ProactivityLevel;
    quietHours: QuietHours;
    shadowMode: boolean;
  };
};

export type BrainProbeResponse = {
  ok: boolean;
  dryRun: boolean;
  shadowMode: boolean;
  skipped: boolean;
  reason?: string;
  outcome: string;
  run?: BrainRunTrace;
  worldSummary?: {
    localTimeText: string;
    city?: string;
    placeName?: string;
    activity?: string;
    noticesCount: number;
    missedCallsCount: number;
    activeGoalsCount: number;
    fingerprint: string;
  };
};

/**
 * Pushes the user's proactivity choice to the cloud.
 *
 * The server runs its own Silence Gate for device-originated events, so a
 * preference that only lives on the phone would silently disagree with what
 * actually gets delivered.
 */
export async function syncProactivityToServer(input: {
  level: ProactivityLevel;
  quietHours?: QuietHours;
  shadowMode?: boolean;
}): Promise<void> {
  await apiFetch('/v1/proactivity', {
    method: 'POST',
    body: {
      level: input.level,
      quietHours: input.quietHours,
      ...(input.shadowMode !== undefined ? { shadowMode: input.shadowMode } : {}),
    },
    timeoutMs: 8000,
  });
}

export async function fetchBrainRuns(limit = 15): Promise<BrainRunsResponse> {
  return apiFetch<BrainRunsResponse>(`/v1/proactive/brain-runs?limit=${limit}`, {
    timeoutMs: 10_000,
  });
}

export async function triggerBrainProbe(
  options: { note?: string; execute?: boolean } = {},
): Promise<BrainProbeResponse> {
  return apiFetch<BrainProbeResponse>('/v1/proactive/brain-probe', {
    method: 'POST',
    body: options,
    timeoutMs: 25_000,
  });
}
