import { useEffect } from 'react';

import { useMuseStore } from '@/src/store/useMuseStore';
import { useA2UIStore } from '@/src/components/a2ui/useA2UIStore';
import { refreshWidgets } from './register';
import { writeWidgetSnapshot } from './widgetStore';

/**
 * Mirrors the small slice of state the home-screen widgets display into MMKV.
 *
 * Widgets render in a headless task with no React tree, so they cannot read
 * zustand. This hook keeps a synchronous snapshot in step with the store and
 * asks the launcher to re-render when something the widgets show actually
 * changed.
 */
export function useWidgetSync(): void {
  const status = useMuseStore((s) => s.status);
  const messages = useMuseStore((s) => s.messages);
  const goals = useMuseStore((s) => s.goals);
  const feed = useMuseStore((s) => s.feed);

  useEffect(() => {
    const pending = messages
      .filter((message) => message.approval?.status === 'pending')
      .slice(0, 4)
      .map((message) => ({
        id: message.approval!.approvalId,
        title: message.approval!.title,
        service: message.approval!.serviceName,
        risk: message.approval!.riskLevel,
      }));

    const latestFeed = feed[0];
    writeWidgetSnapshot({
      statusText: status.statusText,
      agentState: status.state,
      pendingApprovals: pending,
      goals: goals.slice(0, 3).map((goal) => ({
        id: goal.id,
        title: goal.title,
        progress: goal.progress,
        done: goal.steps.filter((step) => step.done).length,
        total: goal.steps.length,
      })),
      briefing: latestFeed
        ? { title: latestFeed.title, bullets: latestFeed.summaryBullets.slice(0, 3) }
        : null,
    });

    // Only the widgets that show this state need re-rendering.
    void refreshWidgets(['MuseOrb', 'ApprovalCenter', 'GoalProgress', 'DailyBriefing']);
  }, [status, messages, goals, feed]);
}

/**
 * Clears the A2UI surfaces that no longer have a message.
 *
 * Surfaces are persisted now, so a card whose message was deleted would
 * otherwise keep rendering after a cold start.
 */
export function useA2UIPrune(): void {
  const messages = useMuseStore((s) => s.messages);
  const surfaces = useA2UIStore((s) => s.surfaces);
  const removeSurface = useA2UIStore((s) => s.removeSurface);

  useEffect(() => {
    const live = new Set(
      messages.map((message) => message.a2uiSurfaceId).filter((id): id is string => Boolean(id)),
    );
    for (const surfaceId of Object.keys(surfaces)) {
      if (!live.has(surfaceId)) removeSurface(surfaceId);
    }
  }, [messages, surfaces, removeSurface]);
}
