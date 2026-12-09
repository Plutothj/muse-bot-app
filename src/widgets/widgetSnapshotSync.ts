import { apiFetch } from '@/src/api/http';
import { readWidgetSnapshot, writeWidgetSnapshot } from './widgetStore';

/**
 * Pulls the aggregated widget state while the app is not running.
 *
 * `widgetTaskHandler` runs in a headless task, so there is no zustand store to
 * read and no chat connection to lean on. `/v1/widget/snapshot` returns
 * everything the five widgets need in one request, which is the whole reason it
 * exists — five separate fetches per refresh would be a battery tax on a feature
 * nobody asked to pay for.
 *
 * Every failure path is silent and keeps the cached snapshot: a widget showing
 * slightly old data is fine, a widget showing an error is not.
 */

type ServerSnapshot = {
  status?: { state?: string; text?: string; activeTasks?: number };
  pendingApprovals?: Array<{ id?: string; title?: string; service?: string; risk?: string }>;
  activeRun?: { label?: string; startedAt?: string } | null;
  nextEvent?: { title?: string; at?: string } | null;
  goals?: Array<{ id: string; title: string; progress: number; done: number; total: number }>;
  briefing?: { title?: string; bullets?: string[] } | null;
  updatedAt?: string;
};

/** Guards against two widget updates racing each other. */
let inFlight: Promise<void> | null = null;

export function refreshWidgetSnapshotFromServer(): Promise<void> {
  inFlight ??= doRefresh().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doRefresh(): Promise<void> {
  try {
    const payload = await apiFetch<ServerSnapshot>('/v1/widget/snapshot', { timeoutMs: 5000 });
    if (!payload) return;

    const previous = readWidgetSnapshot();
    const state = payload.status?.state;
    const agentState =
      state === 'thinking' || state === 'working' || state === 'waiting_approval'
        ? state
        : 'idle';

    writeWidgetSnapshot({
      statusText: payload.status?.text ?? previous.statusText,
      agentState,
      pendingApprovals: (payload.pendingApprovals ?? [])
        .filter((approval) => Boolean(approval.id))
        .slice(0, 4)
        .map((approval) => ({
          id: String(approval.id),
          title: String(approval.title ?? '需要你的确认'),
          service: String(approval.service ?? 'Muse'),
          risk: approval.risk === 'high' ? 'high' : 'medium',
        })),
      activeRun: payload.activeRun
        ? { label: payload.activeRun.label ?? '处理中' }
        : null,
      nextEvent: payload.nextEvent
        ? { title: payload.nextEvent.title ?? '', at: payload.nextEvent.at ?? '' }
        : null,
      goals: (payload.goals ?? []).slice(0, 3).map((goal) => ({
        id: goal.id,
        title: goal.title,
        progress: goal.progress,
        done: goal.done,
        total: goal.total,
      })),
      briefing: payload.briefing
        ? { title: payload.briefing.title ?? 'Muse', bullets: payload.briefing.bullets ?? [] }
        : null,
      updatedAt: payload.updatedAt ?? new Date().toISOString(),
    });
  } catch (error) {
    // Offline, server down, token expired — all mean "keep what we have".
    console.warn('[widget] snapshot refresh failed, keeping cache', error);
  }
}
