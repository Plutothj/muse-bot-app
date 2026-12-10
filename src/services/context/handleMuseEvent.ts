import { router } from 'expo-router';
import { AppState } from 'react-native';

import { useA2UIStore } from '@/src/components/a2ui/useA2UIStore';
import type { A2UIMessage } from '@/src/components/a2ui/types';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { showBanner } from '@/src/components/notifications/InAppBanner';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useProactiveStore } from '@/src/store/useProactiveStore';
import { normalizeTopic } from './proactivePolicy';
import type {
  AgentStatus,
  ApprovalPayload,
  ArtifactRef,
  ParallelPlanState,
  WorkflowRecord,
} from '@/src/types/muse';
import {
  dismissApprovalNotification,
  presentMuseNotification,
} from '@/src/services/notifications/present';
import { resumeMessage, queueMissedReply } from '@/src/services/chatResume';
import { requestSpaceRefresh } from '@/src/services/spaceRefresh';
import { writeSpace } from '@/src/db/spaceCache';
import { releaseWorkflowRun } from '@/src/services/workflowRuns';
import {
  presentApprovalNotification,
  presentProactiveAlert,
} from './deliverProactive';
import { finishPhoneUseSessionIfActive } from './DeviceToolDispatcher';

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

function applyApproval(data: Record<string, unknown>, fallbackThreadId = 'main'): void {
  const approvalId = String(data.approvalId ?? '');
  if (!approvalId) return;
  const store = useMuseStore.getState();
  if (store.messages.some((message) => message.approval?.approvalId === approvalId)) return;

  const riskLevel = (data.riskLevel as ApprovalPayload['riskLevel']) ?? 'medium';
  const threadId = String(data.threadId ?? fallbackThreadId);
  const approval: ApprovalPayload = {
    approvalId,
    actionType: (data.actionType as ApprovalPayload['actionType']) ?? 'other',
    serviceName: String(data.serviceName ?? 'Muse'),
    title: String(data.title ?? '需要你的批准'),
    riskLevel,
    details: Array.isArray(data.details) ? (data.details as ApprovalPayload['details']) : [],
    allowedScopes:
      riskLevel === 'high'
        ? ['once']
        : Array.isArray(data.allowedScopes) && data.allowedScopes.length > 0
          ? (data.allowedScopes as ApprovalPayload['allowedScopes'])
          : ['once', 'task', 'always'],
    selectedScope: (data.selectedScope as ApprovalPayload['selectedScope']) ?? 'once',
    status: 'pending',
    proactiveOrigin: data.proactiveOrigin === true ? true : undefined,
    proactiveReason: typeof data.proactiveReason === 'string' ? data.proactiveReason : undefined,
  };

  store.addMessage({
    id: `approval-msg-${approvalId}`,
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
  void presentApprovalNotification(approval, threadId);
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
          applyApproval(data, threadId);
        } else if (partType === 'data-proactive-notice') {
          const body = String(data.text ?? text);
          const source = data.source ? String(data.source) : undefined;
          const dedupTopic = data.dedupTopic ? String(data.dedupTopic) : undefined;
          const title = String(data.title ?? 'Muse');
          if (body) {
            const existing = useMuseStore
              .getState()
              .messages.some((m) => m.id === `proactive-${messageId}`);
            if (!existing) {
              useMuseStore.getState().addMessage({
                id: `proactive-${messageId}`,
                threadId,
                role: 'agent',
                kind: 'proactive_notice',
                content: body,
                isProactive: true,
                proactiveSource: source,
                proactiveDedupTopic: dedupTopic,
                createdAt: String(event.createdAt ?? new Date().toISOString()),
              });
              useProactiveStore.getState().recordDelivery({
                id: messageId, topic: normalizeTopic(dedupTopic ?? source ?? 'cloud'),
                at: Date.parse(String(event.createdAt ?? '')) || Date.now(), interrupt: true,
              });
              void presentProactiveAlert({
              title,
              body,
              eventType: source,
              dedupTopic,
              threadId,
              });
            }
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
        } else if (partType === 'data-feed-updated') {
          const feedId = String(data.feedId ?? messageId);
          const kind = String(data.kind ?? '');
          const feedTitle = restorePII(String(data.title ?? '今日简报已更新'));
          const feedBody = restorePII(String(data.body ?? '点击查看最新简报详情'));
          const shouldNotify =
            data.notify === true ||
            kind === 'morning_brief' ||
            kind === 'morning' ||
            kind === 'evening_recap' ||
            kind === 'workflow_feed';

          if (shouldNotify) {
            void presentMuseNotification({
              type: 'briefing',
              title: feedTitle,
              body: feedBody,
              identifier: `briefing-${feedId}`,
              data: { kind: 'briefing', feedId },
            });
            if (AppState.currentState === 'active') {
              showBanner({
                title: feedTitle,
                body: feedBody,
                tone: 'info',
                action: {
                  label: '查看简报',
                  onPress: () => router.push('/feed' as never),
                },
              });
            }
          }
        }
      }

      // Workflow results carry metadata plus text, but no separate native card.
      // Treating every data-* part as a rendered card swallowed these replies.
      const hasDataPart = parts.some((part) => {
        const partType = asRecord(part).type;
        return typeof partType === 'string' && partType.startsWith('data-');
      });
      const hasWorkflowResult = parts.some((part) => asRecord(part).type === 'data-workflow-result');
      if (text && parts.length > 0 && (!hasDataPart || hasWorkflowResult)) {
        const exists = useMuseStore.getState().messages.some((m) => m.id === messageId);
        if (!exists) {
          useMuseStore.getState().addMessage({
            id: messageId,
            threadId,
            role: 'agent',
            kind: 'text',
            content: text,
            createdAt: String(event.createdAt ?? new Date().toISOString()),
          });
        }
      }
      requestSpaceRefresh();
      break;
    }

    case 'approval_request': {
      const threadId = String(event.threadId ?? 'main');
      applyApproval(asRecord(event.payload), threadId);
      break;
    }

    case 'chat_reply_ready': {
      const threadId = String(event.threadId ?? 'main');
      const messageId = String(event.messageId ?? '');
      const preview = restorePII(String(event.previewText ?? ''));
      const title = restorePII(String(event.title ?? 'Muse'));
      void finishPhoneUseSessionIfActive(true);
      if (!preview) break;

      if (AppState.currentState === 'active') {
        void resumeMessage(messageId).catch(() => undefined);
        const activeThread = useMuseStore.getState().activeThreadId;
        if (activeThread !== threadId) {
          showBanner({
            title,
            body: preview,
            tone: 'info',
            action: {
              label: '去看看',
              onPress: () => {
                useMuseStore.getState().setActiveThread(threadId);
                router.push('/' as never);
              },
            },
          });
        }
      } else {
        queueMissedReply(threadId, messageId);
        void presentMuseNotification({
          type: 'chat_reply',
          title,
          body: preview,
          identifier: `muse-chat-${threadId}`,
          // Essential: `onChatReplyTap` reads `threadId` + `messageId` from `data`!
          data: {
            threadId,
            messageId,
          },
        });
      }
      break;
    }

    case 'approval_resolved': {
      const approvalId = String(event.approvalId ?? '');
      const status = event.status === 'approved' ? 'approved' : 'rejected';
      if (approvalId) {
        useMuseStore.getState().applyRemoteApprovalStatus(approvalId, status);
        void dismissApprovalNotification(approvalId);
      }
      break;
    }

    case 'approval_expired': {
      const approvalId = String(event.approvalId ?? '');
      if (approvalId) {
        useMuseStore.getState().applyRemoteApprovalStatus(approvalId, 'expired');
        void dismissApprovalNotification(approvalId);
      }
      break;
    }

    case 'agent_status': {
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
      break;
    }

    case 'places_updated': {
      void import('@/src/services/context/Geofencing')
        .then((mod) => mod.syncGeofencesFromLearnedPlaces())
        .catch(() => undefined);
      break;
    }

    case 'workflow_run': {
      const workflowId = String(event.workflowId ?? '');
      const status = String(event.status ?? 'running');
      if (!workflowId) return;
      if (!['running', 'success', 'failed', 'waiting_approval', 'cancelled'].includes(status)) return;
      useMuseStore.getState().setWorkflows(
        useMuseStore.getState().workflows.map((workflow) =>
          workflow.id === workflowId
            ? {
                ...workflow,
                lastRunAt: typeof event.createdAt === 'string' ? event.createdAt : new Date().toISOString(),
                lastRunStatus: status as WorkflowRecord['lastRunStatus'],
              }
            : workflow,
        ),
      );
      if (status === 'success' || status === 'failed' || status === 'cancelled') {
        releaseWorkflowRun(workflowId, String(event.runId ?? ''));
      }
      void writeSpace('workflows', useMuseStore.getState().workflows);
      requestSpaceRefresh();
      break;
    }

    case 'notification': {
      const notif = asRecord(event.notification);
      const notifType = String(notif.type ?? 'proactive_notice');
      const title = restorePII(String(notif.title ?? 'Muse'));
      const body = restorePII(String(notif.body ?? ''));
      if (!body) break;
      const mappedType =
        notifType === 'briefing'
          ? 'briefing'
          : notifType === 'undo_receipt'
            ? 'undo_receipt'
            : notifType === 'chat_reply'
              ? 'chat_reply'
              : 'proactive_notice';
      void presentMuseNotification({
        type: mappedType,
        title,
        body,
        identifier: typeof notif.id === 'string' ? notif.id : undefined,
        data: { kind: mappedType, ...asRecord(notif.data) },
      });
      if (AppState.currentState === 'active') {
        showBanner({
          title,
          body,
          tone: 'info',
          ...(mappedType === 'briefing'
            ? { action: { label: '查看简报', onPress: () => router.push('/feed' as never) } }
            : {}),
        });
      }
      if (mappedType === 'briefing') requestSpaceRefresh();
      break;
    }

    default:
      break;
  }
}
