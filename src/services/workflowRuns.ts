import { create } from 'zustand';

import { apiFetch, isAuthError } from '@/src/api/http';

export const WORKFLOW_RUN_MONITOR_MS = 10 * 60_000;
export const WORKFLOW_RUN_POLL_MS = 4000;

export type PendingWorkflowRun = {
  workflowId: string;
  runId: string;
  name: string;
  acceptedAt: number;
};

type WorkflowRunsState = {
  starting: Record<string, boolean>;
  pending: Record<string, PendingWorkflowRun>;
};

// Requests and accepted runs share a single lock across cards and the workflow
// screen. These process-local monitors are intentionally not persisted.
export const useWorkflowRunsStore = create<WorkflowRunsState>(() => ({ starting: {}, pending: {} }));

export function beginWorkflowRunRequest(workflowId: string): boolean {
  const state = useWorkflowRunsStore.getState();
  if (state.starting[workflowId] || state.pending[workflowId]) return false;
  useWorkflowRunsStore.setState({ starting: { ...state.starting, [workflowId]: true } });
  return true;
}

export function finishWorkflowRunRequest(workflowId: string): void {
  useWorkflowRunsStore.setState((state) => {
    const starting = { ...state.starting };
    delete starting[workflowId];
    return { starting };
  });
}

export function trackWorkflowRun(input: Omit<PendingWorkflowRun, 'acceptedAt'>): void {
  if (typeof input.runId !== 'string' || !input.runId.trim()) {
    throw new Error('服务器未返回运行编号，请在活动控制台确认任务状态。');
  }
  useWorkflowRunsStore.setState((state) => {
    const starting = { ...state.starting };
    delete starting[input.workflowId];
    return {
      starting,
      pending: { ...state.pending, [input.workflowId]: { ...input, acceptedAt: Date.now() } },
    };
  });
}

/** A stale response or a previous run's socket event must never unlock a new run. */
export function releaseWorkflowRun(workflowId: string, runId: string): boolean {
  const state = useWorkflowRunsStore.getState();
  if (!runId || state.pending[workflowId]?.runId !== runId) return false;
  const pending = { ...state.pending };
  delete pending[workflowId];
  useWorkflowRunsStore.setState({ pending });
  return true;
}

export type WorkflowRunCheck = {
  workflowId: string;
  runId: string;
  outcome: 'pending' | 'terminal' | 'auth' | 'timeout';
};

/** The first list refresh can precede run creation; poll the accepted id itself. */
export async function checkWorkflowRuns(
  runs: PendingWorkflowRun[],
  signal?: AbortSignal,
): Promise<WorkflowRunCheck[]> {
  return Promise.all(runs.map(async (run): Promise<WorkflowRunCheck> => {
    const base = { workflowId: run.workflowId, runId: run.runId };
    const remaining = run.acceptedAt + WORKFLOW_RUN_MONITOR_MS - Date.now();
    if (remaining <= 0) return { ...base, outcome: 'timeout' };
    try {
      const payload = await apiFetch<{ runs?: Array<{ id: string; status: string }> }>(
        `/v1/workflows/${encodeURIComponent(run.workflowId)}/runs`,
        { signal, timeoutMs: Math.min(20_000, remaining) },
      );
      const current = payload.runs?.find((candidate) => candidate.id === run.runId);
      const terminal = current && ['success', 'failed', 'cancelled'].includes(current.status);
      return { ...base, outcome: terminal ? 'terminal' : 'pending' };
    } catch (error) {
      // Auth failures need user action; a transient outage is never a terminal
      // run state and remains eligible for the bounded poll.
      if (isAuthError(error)) return { ...base, outcome: 'auth' };
      const expired = Date.now() - run.acceptedAt >= WORKFLOW_RUN_MONITOR_MS;
      return { ...base, outcome: expired ? 'timeout' : 'pending' };
    }
  }));
}

export function settleWorkflowRunChecks(checks: WorkflowRunCheck[]): { refresh: boolean; notices: string[] } {
  let refresh = false;
  const notices: string[] = [];
  for (const check of checks) {
    if (check.outcome === 'pending') continue;
    const tracked = useWorkflowRunsStore.getState().pending[check.workflowId];
    if (!tracked || !releaseWorkflowRun(check.workflowId, check.runId)) continue;
    if (check.outcome === 'terminal') refresh = true;
    else if (check.outcome === 'auth') {
      notices.push(`「${tracked.name}」状态检查需要重新认证，请前往「设置 → 系统与诊断 → 服务器」配置访问令牌。`);
    } else {
      notices.push(`「${tracked.name}」状态确认已超过10分钟，已停止本机检查。任务可能仍在执行，请到活动控制台查看。`);
    }
  }
  return { refresh, notices };
}
