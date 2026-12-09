import { restorePIIValue } from '@/src/ai/local/piiRedaction';
import type { DeviceToolCallRequest } from '@/src/types/deviceTools';
import type { ApprovalPayload } from '@/src/types/muse';
import { useMuseStore } from '@/src/store/useMuseStore';
import { presentApprovalNotification } from './deliverProactive';
import { rememberPendingCall } from './pendingDeviceCalls';

/**
 * Bridges a cloud-initiated device tool call that needs confirmation into the
 * chat stream as a structured HITL approval card.
 *
 * Contract: the native layer refuses to run `requiresUserConfirm` tools, so the
 * only way they can ever execute is through this path — approve in chat, then
 * dispatch the call again with the approval granted.
 */

type ToolPresentation = {
  actionType: ApprovalPayload['actionType'];
  serviceName: string;
  title: string;
  riskLevel: ApprovalPayload['riskLevel'];
  details: Array<{ label: string; value: string }>;
};

function describeCall(call: DeviceToolCallRequest): ToolPresentation {
  // The cloud only knows placeholders; the person approving must see the real
  // number, address and contact name.
  const args = restorePIIValue(call.args ?? {}) as Record<string, unknown>;

  switch (call.tool) {
    case 'device.reply_notification':
      return {
        actionType: 'external_post',
        serviceName: String(args.appName ?? '通知栏'),
        title: `代发回复给 ${String(args.senderName ?? '对方')}`,
        riskLevel: 'high',
        details: [
          { label: '应用', value: String(args.appName ?? '—') },
          { label: '联系人', value: String(args.senderName ?? '—') },
          { label: '内容', value: String(args.replyText ?? '') },
        ],
      };

    case 'device.calendar_delete_event':
      return {
        actionType: 'calendar_write',
        serviceName: '系统日历',
        title: '删除日程',
        riskLevel: 'high',
        details: [
          { label: '日程', value: String(args.titleSnapshot ?? '—') },
          { label: '事件 ID', value: String(args.eventId ?? '—') },
        ],
      };

    case 'device.calendar_upsert_event':
      return {
        actionType: 'calendar_write',
        serviceName: '系统日历',
        title: args.eventId ? '修改日程' : '新建日程',
        riskLevel: 'medium',
        details: [
          { label: '标题', value: String(args.title ?? '—') },
          {
            label: '开始',
            value: args.startDateIso ? new Date(String(args.startDateIso)).toLocaleString() : '—',
          },
          {
            label: '结束',
            value: args.endDateIso ? new Date(String(args.endDateIso)).toLocaleString() : '—',
          },
        ],
      };

    default:
      return {
        actionType: 'other',
        serviceName: 'Muse',
        title: `需要确认：${call.tool}`,
        riskLevel: 'medium',
        details: Object.entries(args)
          .slice(0, 4)
          .map(([label, value]) => ({ label, value: String(value) })),
      };
  }
}

/**
 * Adds the approval card to chat. Returns the approval id so callers can await
 * the user's decision if they need to.
 */
export async function requestDeviceToolApproval(
  call: DeviceToolCallRequest,
  threadId = 'main',
): Promise<string> {
  const approvalId = `approval-${call.callId}`;
  const presentation = describeCall(call);

  // Keep the call around so approving it can actually execute the action.
  rememberPendingCall(call);

  // Dedupe: the same call arriving twice (reconnect) must not double-card.
  const existing = useMuseStore
    .getState()
    .messages.find((message) => message.approval?.approvalId === approvalId);
  if (existing) return approvalId;

  const approval: ApprovalPayload = {
    approvalId,
    actionType: presentation.actionType,
    serviceName: presentation.serviceName,
    title: presentation.title,
    riskLevel: presentation.riskLevel,
    details: presentation.details,
    allowedScopes: presentation.riskLevel === 'high' ? ['once'] : ['once', 'task', 'always'],
    selectedScope: 'once',
    status: 'pending',
  };

  useMuseStore.getState().addMessage({
    id: `approval-msg-${call.callId}`,
    threadId,
    role: 'agent',
    kind: 'approval_request',
    createdAt: new Date().toISOString(),
    approval,
  });

  useMuseStore.setState((state) => ({
    status: {
      ...state.status,
      state: 'waiting_approval',
      statusText: '等待你的批准',
      pendingApprovalCount: state.status.pendingApprovalCount + 1,
    },
  }));

  await presentApprovalNotification(approval, threadId);

  return approvalId;
}

/** Resolves the latest known status of an approval card. */
export function getApprovalStatus(approvalId: string): ApprovalPayload['status'] | null {
  const message = useMuseStore
    .getState()
    .messages.find((item) => item.approval?.approvalId === approvalId);
  return message?.approval?.status ?? null;
}
