import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';

/**
 * Posts the user's decision back to the cloud.
 *
 * Without this the tool that requested approval stays suspended until it times
 * out, and the agent can never continue past the card. The scope chosen on the
 * card is forwarded so "同类自动允许" can be honored server-side.
 */
export async function resolveCloudApproval(
  approvalId: string,
  status: 'approved' | 'rejected',
): Promise<void> {
  const message = useMuseStore
    .getState()
    .messages.find((item) => item.approval?.approvalId === approvalId);
  const scope = message?.approval?.selectedScope ?? 'once';

  try {
    await apiFetch<{ approval: unknown }>(`/v1/approvals/${approvalId}/resolve`, {
      method: 'POST',
      body: { status, scope },
      timeoutMs: 15_000,
    });
  } catch (error) {
    // Keep the local card in its decided state: the user's intent is recorded,
    // and a retry would need a server-side replay anyway.
    console.warn('[approval] failed to reach cloud', error);
  }
}
