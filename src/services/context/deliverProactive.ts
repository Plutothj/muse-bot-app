import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { presentMuseNotification } from '@/src/services/notifications/present';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ProactiveDecision } from '@/src/types/context';

type DeliverArgs = {
  decision: ProactiveDecision;
  /** Overrides the decision body, e.g. richer copy from a scenario. */
  body?: string;
  /** e.g. "地理围栏" / "目标：半马备赛" */
  source?: string;
  threadId?: string;
};

/**
 * Single delivery path for proactive messages.
 *
 * The ProactiveEngine only decides *whether* to speak; this module performs
 * the actual Tier 2 side effects: an in-chat bubble plus (optionally) a local
 * notification. Tier 0/1 stay silent in chat and are handled by the caller.
 */
export async function deliverProactiveMessage({
  decision,
  body,
  source,
  threadId = 'main',
}: DeliverArgs): Promise<boolean> {
  if (decision.suppressed || decision.tier < 2) return false;

  const title = decision.title ?? 'Muse';
  const text = body ?? decision.body ?? '';
  if (!text) return false;

  useMuseStore.getState().addMessage({
    id: `proactive-${decision.eventId}`,
    threadId,
    role: 'agent',
    kind: 'proactive_notice',
    content: text,
    isProactive: true,
    proactiveSource: source,
    createdAt: new Date().toISOString(),
  });

  // Tier 2 is the "standard push" tier per the delivery spec: chat bubble plus
  // a system notification. Tier 3 only adds interactive/voice handling on top.
  await presentLocalNotification(title, text);

  return true;
}

/** Best-effort local notification; never throws into the caller. */
export async function presentLocalNotification(
  title: string,
  body: string,
  /**
   * Approval notifications pass their id so the lock-screen buttons can resolve
   * the right card. Without it the native action had nothing to act on.
   */
  approvalId?: string,
): Promise<void> {
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;

    // Route through the channel matrix so proactive messages land on
    // muse_proactive and approvals on muse_approval, instead of one shared
    // channel that made approvals indistinguishable from routine updates.
    if (approvalId) {
      await presentMuseNotification({
        type: 'approval_request',
        title,
        body,
        approval: { approvalId, serviceName: 'Muse', riskLevel: 'medium' },
      });
      return;
    }
    await presentMuseNotification({ type: 'proactive_notice', title, body });
  } catch {
    // Notifications are a bonus; the in-chat bubble already landed.
  }
}
