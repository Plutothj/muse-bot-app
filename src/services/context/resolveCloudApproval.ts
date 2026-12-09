import { apiFetch } from '@/src/api/http';
import { loadAuthToken } from '@/src/services/authToken';
import { dismissApprovalNotification } from '@/src/services/notifications/present';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ApprovalPayload } from '@/src/types/muse';

export type ResolveCloudApprovalResult = {
  ok: boolean;
  alreadyResolved?: boolean;
  resumedVia?: 'memory' | 'workflow' | 'agent_continuation' | 'none';
  error?: string;
};

type ServerApprovalRow = {
  id: string;
  threadId?: string | null;
  actionType?: string;
  status?: 'pending' | 'approved' | 'rejected' | 'expired';
  scope?: 'once' | 'task' | 'always';
  createdAt?: string;
  payload?: {
    title?: string;
    serviceName?: string;
    riskLevel?: 'low' | 'medium' | 'high';
    details?: Array<{ label: string; value: string }>;
    allowedScopes?: Array<'once' | 'task' | 'always'>;
    proactiveOrigin?: boolean;
    proactiveReason?: string;
  } | null;
};

/**
 * Posts the user's decision back to the cloud with auth readiness, 1 retry,
 * tray notification dismissal, and rollback on failure so the local card and
 * cloud record never silently drift apart.
 */
export async function resolveCloudApproval(
  approvalId: string,
  status: 'approved' | 'rejected',
): Promise<ResolveCloudApprovalResult> {
  // Always ensure the auth token is loaded (critical on cold-start from tray).
  await loadAuthToken().catch(() => undefined);

  const message = useMuseStore
    .getState()
    .messages.find((item) => item.approval?.approvalId === approvalId);
  const scope = message?.approval?.selectedScope ?? 'once';

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await apiFetch<{
        approval?: ServerApprovalRow;
        alreadyResolved?: boolean;
        resumedVia?: ResolveCloudApprovalResult['resumedVia'];
      }>(`/v1/approvals/${encodeURIComponent(approvalId)}/resolve`, {
        method: 'POST',
        body: { status, scope },
        timeoutMs: 15_000,
      });

      await dismissApprovalNotification(approvalId);
      if (response.approval?.status === 'expired') {
        useMuseStore.getState().applyRemoteApprovalStatus(approvalId, 'expired');
        showToast('该审批已超时过期');
        return { ok: true, alreadyResolved: true };
      }
      if (response.resumedVia === 'agent_continuation') {
        showToast('已批准，Muse 正在继续执行');
      }
      return {
        ok: true,
        alreadyResolved: response.alreadyResolved,
        resumedVia: response.resumedVia,
      };
    } catch (error) {
      lastError = error;
      const statusCode = (error as { status?: number })?.status;
      // 404 means this approval only existed locally (e.g. local device tool or mock).
      if (statusCode === 404) {
        await dismissApprovalNotification(approvalId);
        return { ok: true };
      }
      // Do not retry 4xx client errors.
      if (statusCode && statusCode >= 400 && statusCode < 500) break;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }

  // Cloud could not be reached: revert optimistic lock so the user can retry.
  useMuseStore.getState().revertApprovalPending(approvalId);
  const reason = lastError instanceof Error ? lastError.message : '网络异常';
  showToast(`审批同步失败（${reason}），请重试`);
  console.warn('[approval] failed to reach cloud after retry', lastError);
  return { ok: false, error: reason };
}

/**
 * Fetches every pending approval from the server and hydrates missing cards into
 * the local transcript & badge counter.
 *
 * Without this, an approval created while the phone's WebSocket was asleep (or
 * while the app was killed) stayed stranded on the server forever.
 */
export async function syncPendingApprovalsFromServer(): Promise<number> {
  try {
    await loadAuthToken().catch(() => undefined);
    const data = await apiFetch<{ approvals?: ServerApprovalRow[] }>('/v1/approvals?status=pending', {
      timeoutMs: 8_000,
    });
    const rows = data.approvals ?? [];
    const store = useMuseStore.getState();

    // Mark any local pending cards that are no longer pending on the server?
    // Keep local device-only pending cards (`approval-call-...`), and add missing cloud cards.
    let added = 0;
    for (const row of rows) {
      if (!row.id) continue;
      const exists = store.messages.some((m) => m.approval?.approvalId === row.id);
      if (exists) continue;
      const payload = row.payload ?? {};
      const riskLevel: 'medium' | 'high' =
        payload.riskLevel === 'high' || row.actionType === 'payment' ? 'high' : 'medium';
      const approval: ApprovalPayload = {
        approvalId: row.id,
        actionType: (row.actionType as ApprovalPayload['actionType']) ?? 'other',
        serviceName: String(payload.serviceName ?? 'Muse'),
        title: String(payload.title ?? '需要你的批准'),
        riskLevel,
        details: Array.isArray(payload.details) ? payload.details : [],
        allowedScopes:
          riskLevel === 'high'
            ? ['once']
            : Array.isArray(payload.allowedScopes) && payload.allowedScopes.length > 0
              ? payload.allowedScopes
              : ['once', 'task', 'always'],
        selectedScope: 'once',
        status: 'pending',
        proactiveOrigin: payload.proactiveOrigin === true ? true : undefined,
        proactiveReason:
          typeof payload.proactiveReason === 'string' ? payload.proactiveReason : undefined,
      };
      store.addMessage({
        id: `approval-msg-${row.id}`,
        threadId: row.threadId || 'main',
        role: 'agent',
        kind: 'approval_request',
        createdAt: row.createdAt ?? new Date().toISOString(),
        approval,
      });
      added += 1;
    }

    const totalPending = useMuseStore
      .getState()
      .messages.filter((m) => m.approval?.status === 'pending').length;

    if (totalPending > 0) {
      useMuseStore.setState((state) => ({
        status: {
          ...state.status,
          state: 'waiting_approval',
          statusText: '等待你的批准',
          pendingApprovalCount: totalPending,
        },
      }));
    }
    return added;
  } catch {
    return 0;
  }
}
