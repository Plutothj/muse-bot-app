import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { AppState } from 'react-native';

import { restorePII } from '@/src/ai/local/piiRedaction';
import { showBanner } from '@/src/components/notifications/InAppBanner';
import { presentMuseNotification } from '@/src/services/notifications/present';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ProactiveDecision } from '@/src/types/context';
import type { ApprovalPayload } from '@/src/types/muse';

type DeliverArgs = {
  decision: ProactiveDecision;
  /** Overrides the decision body, e.g. richer copy from a scenario. */
  body?: string;
  /** e.g. "地理围栏" / "目标：半马备赛" */
  source?: string;
  /** Semantic event type so notification feedback actions know what to tune. */
  eventType?: string;
  dedupTopic?: string;
  threadId?: string;
};

/**
 * Single delivery path for proactive messages.
 *
 * The ProactiveEngine only decides *whether* to speak; this module performs
 * the actual Tier 2 side effects: an in-chat bubble plus a foreground banner
 * or system notification. Tier 0/1 stay silent in chat and are handled by the caller.
 */
export async function deliverProactiveMessage({
  decision,
  body,
  source,
  eventType,
  dedupTopic,
  threadId = 'main',
}: DeliverArgs): Promise<boolean> {
  if (decision.suppressed || decision.tier < 1) return false;

  const title = decision.title ?? 'Muse';
  const text = body ?? decision.body ?? '';
  if (!text) return false;

  const messageId = `proactive-${decision.eventId}`;
  if (decision.tier === 1) {
    if (useMuseStore.getState().feed.some((item) => item.id === messageId)) return false;
    useMuseStore.setState((state) => ({ feed: [{
      id: messageId, title, editionLabel: '主动关心', summaryBullets: [text],
      isRead: false, createdAt: new Date().toISOString(),
    }, ...state.feed].slice(0, 180) }));
    return true;
  }
  const existing = useMuseStore.getState().messages.some((m) => m.id === messageId);
  if (existing) return false;
  if (!existing) {
    useMuseStore.getState().addMessage({
      id: messageId,
      threadId,
      role: 'agent',
      kind: 'proactive_notice',
      content: text,
      isProactive: true,
      proactiveSource: source ?? eventType,
      proactiveDedupTopic: dedupTopic,
      createdAt: new Date().toISOString(),
    });
  }

  await presentProactiveAlert({ title, body: text, eventType, dedupTopic, threadId }).catch(() => undefined);
  return true;
}

/** Shows a Liquid Glass foreground banner when active, or a channel-routed OS notification. */
export async function presentProactiveAlert(input: {
  title: string;
  body: string;
  eventType?: string;
  dedupTopic?: string;
  threadId?: string;
}): Promise<void> {
  const safeTitle = restorePII(input.title);
  const safeBody = restorePII(input.body);
  if (AppState.currentState === 'active') {
    showBanner({
      title: safeTitle,
      body: safeBody,
      tone: 'info',
      durationMs: 4500,
      onPress: () => {
        if (input.threadId) useMuseStore.getState().setActiveThread(input.threadId);
        router.push('/' as never);
      },
      action: {
        label: '查看',
        onPress: () => {
          if (input.threadId) useMuseStore.getState().setActiveThread(input.threadId);
          router.push('/' as never);
        },
      },
    });
    return;
  }

  await presentMuseNotification({
    type: 'proactive_notice',
    title: safeTitle,
    body: safeBody,
    data: {
      eventType: input.eventType,
      dedupTopic: input.dedupTopic,
      threadId: input.threadId ?? 'main',
    },
  });
}

/**
 * Presents a rich approval alert:
 *  - Foreground: Liquid Glass banner with fast actions (high-risk opens details;
 *    medium-risk supports inline approve/reject).
 *  - Background: channel-routed Android notification with full restored details
 *    and risk-appropriate tray buttons (`APPROVAL_HIGH_RISK` vs `APPROVAL_CATEGORY`).
 */
export async function presentApprovalNotification(
  approval: ApprovalPayload,
  threadId = 'main',
): Promise<void> {
  const safeTitle = restorePII(approval.title);
  const safeService = restorePII(approval.serviceName || 'Muse');
  const detailLines = (approval.details ?? [])
    .map((d) => `${restorePII(d.label)}：${restorePII(d.value)}`)
    .filter(Boolean);
  const highRisk = approval.riskLevel === 'high';
  const isProactiveDraft = approval.proactiveOrigin === true;

  if (AppState.currentState === 'active') {
    const preview = detailLines[0] ? `${safeService} · ${detailLines[0]}` : safeService;
    showBanner({
      title: isProactiveDraft
        ? `Muse 主动建议 · ${safeTitle}`
        : highRisk
          ? `高风险审批 · ${safeTitle}`
          : `需你批准 · ${safeTitle}`,
      body: preview,
      tone: highRisk && !isProactiveDraft ? 'warning' : 'info',
      durationMs: 8000,
      onPress: () => {
        useMuseStore.getState().setActiveThread(threadId);
        router.push('/' as never);
      },
      secondaryAction: {
        label: '拒绝',
        onPress: () => {
          useMuseStore.getState().setApprovalStatus(approval.approvalId, 'rejected');
        },
      },
      action: highRisk
        ? {
            label: '去核对',
            onPress: () => {
              useMuseStore.getState().setActiveThread(threadId);
              router.push('/' as never);
            },
          }
        : {
            label: '批准',
            onPress: () => {
              useMuseStore.getState().setApprovalStatus(approval.approvalId, 'approved');
            },
          },
    });
  }

  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;

    await presentMuseNotification({
      type: 'approval_request',
      title: isProactiveDraft
        ? `Muse 主动建议：${safeTitle}`
        : highRisk
          ? `高风险审批：${safeTitle}`
          : `Muse 等待你的批准`,
      body: safeTitle,
      approval: {
        approvalId: approval.approvalId,
        serviceName: safeService,
        riskLevel: approval.riskLevel,
        proactiveOrigin: approval.proactiveOrigin,
        detailLines,
        threadId,
      },
    });
  } catch {
    // Additive: the card is already in the transcript.
  }
}

/** Legacy compatibility wrapper. */
export async function presentLocalNotification(
  title: string,
  body: string,
  approvalId?: string,
): Promise<void> {
  if (approvalId) {
    await presentMuseNotification({
      type: 'approval_request',
      title,
      body,
      approval: { approvalId, serviceName: 'Muse', riskLevel: 'medium' },
    });
    return;
  }
  await presentProactiveAlert({ title, body });
}
