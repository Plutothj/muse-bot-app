import { useA2UIStore } from '@/src/components/a2ui/useA2UIStore';
import type { A2UIMessage } from '@/src/components/a2ui/types';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { useMuseStore } from '@/src/store/useMuseStore';
import type {
  AgentStatus,
  ApprovalPayload,
  ArtifactRef,
  ParallelPlanState,
  WorkflowRecord,
} from '@/src/types/muse';
import { presentMuseNotification } from '@/src/services/notifications/present';
import { resumeMessage, queueMissedReply } from '@/src/services/chatResume';
import { presentLocalNotification } from './deliverProactive';
import { AppState } from 'react-native';

/**
 * Handles `muse_event` frames pushed by the cloud over the device socket.
 *
 * These are the server's own outbound events (proactive bubbles, plan updates,
 * approval requests from tools, feed refreshes). They arrive outside any chat
 * request, so each one is folded straight into the store.
 */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function textOfParts(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => asRecord(part).type === 'text')
    .map((part) => String(asRecord(part).text ?? ''))
    .join('');
}

function applyApproval(data: Record<string, unknown>): void {
  const approvalId = String(data.approvalId ?? '');
  if (!approvalId) return;
  const store = useMuseStore.getState();
  if (store.messages.some((message) => message.approval?.approvalId === approvalId)) return;

  const approval: ApprovalPayload = {
    approvalId,
    actionType: (data.actionType as ApprovalPayload['actionType']) ?? 'other',
    serviceName: String(data.serviceName ?? 'Muse'),
    title: String(data.title ?? '需要你的批准'),
    riskLevel: (data.riskLevel as ApprovalPayload['riskLevel']) ?? 'medium',
    details: Array.isArray(data.details) ? (data.details as ApprovalPayload['details']) : [],
    allowedScopes: Array.isArray(data.allowedScopes)
      ? (data.allowedScopes as ApprovalPayload['allowedScopes'])
      : ['once', 'task', 'always'],
    selectedScope: (data.selectedScope as ApprovalPayload['selectedScope']) ?? 'once',
    status: 'pending',
  };

  store.addMessage({
    id: `approval-msg-${approvalId}`,
    threadId: String(data.threadId ?? 'main'),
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
  void presentLocalNotification('Muse 等待你的批准', approval.title, approvalId);
}

export function handleMuseEvent(event: Record<string, unknown>): void {
  const type = String(event?.type ?? '');

  switch (type) {
    case 'thread_message': {
      const threadId = String(event.threadId ?? 'main');
      const messageId = String(event.messageId ?? `srv-${Date.now()}`);
      const parts = Array.isArray(event.parts) ? event.parts : [];
      const text = textOfParts(parts);

      for (const part of parts) {
        const record = asRecord(part);
        const partType = String(record.type ?? '');
        const data = asRecord(record.data);

        if (partType === 'data-approval-request') {
          applyApproval(data);
        } else if (partType === 'data-proactive-notice') {
          const body = String(data.text ?? text);
          if (body) {
            useMuseStore.getState().addMessage({
              id: `proactive-${messageId}`,
              threadId,
              role: 'agent',
              kind: 'proactive_notice',
              content: body,
              proactiveSource: data.source ? String(data.source) : undefined,
              createdAt: String(event.createdAt ?? new Date().toISOString()),
            });
            void presentLocalNotification(String(data.title ?? 'Muse'), body);
          }
        } else if (partType === 'data-artifact-card') {
          const artifact = data as unknown as ArtifactRef;
          if (artifact.id) {
            useMuseStore.getState().addArtifact({
              ...artifact,
              updatedAt: artifact.updatedAt ?? new Date().toISOString(),
            });
            useMuseStore.getState().addMessage({
              id: `artifact-msg-${artifact.id}`,
              threadId,
              role: 'agent',
              kind: 'artifact_card',
              createdAt: new Date().toISOString(),
              artifact,
            });
          }
        } else if (partType === 'data-parallel-plan') {
          const plan = data as unknown as ParallelPlanState;
          if (plan.planId) {
            const planMessageId = `plan-${plan.planId}`;
            const existing = useMuseStore
              .getState()
              .messages.some((message) => message.id === planMessageId);
            if (existing) {
              useMuseStore.setState((state) => ({
                messages: state.messages.map((message) =>
                  message.id === planMessageId ? { ...message, plan } : message,
                ),
              }));
            } else {
              useMuseStore.getState().addMessage({
                id: planMessageId,
                threadId: plan.threadId ?? threadId,
                role: 'agent',
                kind: 'parallel_plan',
                createdAt: plan.updatedAt ?? new Date().toISOString(),
                plan,
              });
            }
          }
        } else if (partType === 'data-workflow-proposal') {
          const workflow = data as unknown as WorkflowRecord;
          if (workflow.id) {
            useMuseStore.getState().upsertWorkflow({ ...workflow, enabled: false });
          }
        } else if (partType === 'data-a2ui') {
          const payload = (data.message ?? data) as A2UIMessage;
          if ('createSurface' in payload || 'updateComponents' in payload) {
            useA2UIStore.getState().applyMessage(payload);
          }
        }
      }

      // Plain-text server messages (workflow results) still need a bubble.
      const hasDataPart = parts.some((part) => {
        const partType = asRecord(part).type;
        return typeof partType === 'string' && partType.startsWith('data-');
      });
      if (text && parts.length > 0 && !hasDataPart) {
        useMuseStore.getState().addMessage({
          id: messageId,
          threadId,
          role: 'agent',
          kind: 'text',
          content: text,
          createdAt: String(event.createdAt ?? new Date().toISOString()),
        });
      }
      break;
    }

    case 'approval_request': {
      applyApproval(asRecord(event.payload));
      break;
    }

    case 'chat_reply_ready': {
      // The turn finished while this app was in the background (or the SSE
      // stream had already died). The server is telling us the answer exists so
      // we can raise a `muse_chat` heads-up instead of the user finding an
      // unanswered message when they come back.
      const threadId = String(event.threadId ?? 'main');
      const messageId = String(event.messageId ?? '');
      const preview = restorePII(String(event.previewText ?? ''));
      const title = restorePII(String(event.title ?? 'Muse'));
      if (!preview) break;

      // A notification is not a transcript. If the app is in the foreground the
      // transcript is what matters, so pull the message straight away; if it is
      // in the background, queue the id and let the AppState handler fill it in
      // when the user comes back (or taps the banner).
      if (AppState.currentState === 'active') {
        void resumeMessage(messageId).catch(() => undefined);
      } else {
        queueMissedReply(threadId, messageId);
        void presentMuseNotification({
          type: 'chat_reply',
          title,
          body: preview,
          // One slot per thread: a second reply in the same conversation
          // replaces the first instead of stacking.
          identifier: `muse-chat-${threadId}`,
        });
      }
      break;
    }

    case 'approval_resolved': {
      const approvalId = String(event.approvalId ?? '');
      const status = event.status === 'approved' ? 'approved' : 'rejected';
      if (approvalId) useMuseStore.getState().applyRemoteApprovalStatus(approvalId, status);
      break;
    }

    case 'agent_status': {
      // Pushed on every server-side state change, so cron/workflow work shows
      // up in the header without waiting for the next poll.
      const next = asRecord(event.status);
      const state = String(next.state ?? '');
      if (!['idle', 'thinking', 'working', 'waiting_approval'].includes(state)) break;
      useMuseStore.setState({
        status: {
          state: state as AgentStatus['state'],
          statusText: String(next.statusText ?? ''),
          activeTaskCount: Number(next.activeTaskCount ?? 0),
          pendingApprovalCount: Number(next.pendingApprovalCount ?? 0),
        },
      });
      break;
    }

    case 'context_snapshot': {
      // Snapshot deltas are already applied by ContextSync; nothing to render.
      break;
    }

    case 'workflow_run': {
      const workflowId = String(event.workflowId ?? '');
      const status = String(event.status ?? 'running');
      if (!workflowId) return;
      useMuseStore.getState().setWorkflows(
        useMuseStore.getState().workflows.map((workflow) =>
          workflow.id === workflowId
            ? {
                ...workflow,
                lastRunAt: new Date().toISOString(),
                lastRunStatus: status as WorkflowRecord['lastRunStatus'],
              }
            : workflow,
        ),
      );
      break;
    }

    default:
      break;
  }
}
