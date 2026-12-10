import type { WidgetTaskHandlerProps } from 'react-native-android-widget';

import { apiFetch, setAuthTokenProvider } from '@/src/api/http';
import { getCachedToken, loadAuthToken } from '@/src/services/authToken';

import {
  renderApprovalCenterWidget,
  renderBriefingWidget,
  renderGoalWidget,
  renderMuseOrbWidget,
  renderQuickAskWidget,
} from './renderers';
import { refreshWidgetSnapshotFromServer } from './widgetSnapshotSync';
import { readWidgetSnapshot, writeWidgetSnapshot } from './widgetStore';

async function resolveApprovalInBackground(
  approvalId: string,
  decision: 'approved' | 'rejected',
): Promise<void> {
  // Optimistically remove the item so the widget reflects the tap immediately.
  const current = readWidgetSnapshot();
  writeWidgetSnapshot({
    pendingApprovals: current.pendingApprovals.filter((a) => a.id !== approvalId),
    statusText: decision === 'approved' ? '已批准，执行中…' : '已拒绝该操作',
  });

  try {
    // The headless task never boots the app, so the transport has no token
    // provider installed; without this the resolve comes back 401.
    setAuthTokenProvider(() => getCachedToken());
    await loadAuthToken().catch(() => undefined);
    if (!getCachedToken()) return;
    await apiFetch(`/v1/approvals/${encodeURIComponent(approvalId)}/resolve`, {
      method: 'POST',
      // The server contract is `status`, not `decision`, and apiFetch serializes
      // the object itself — a JSON string here would double-encode it.
      body: { status: decision, scope: 'once' },
      timeoutMs: 6_000,
    });
    await refreshWidgetSnapshotFromServer();
  } catch (err) {
    console.warn('[widget] background approval failed', err);
  }
}

/**
 * Headless widget task handler with real in-place interactions:
 * - `REFRESH_WIDGET`: pulls latest `/v1/widget/snapshot` and re-renders.
 * - `APPROVE_ITEM` / `REJECT_ITEM`: resolves medium-risk approvals directly
 *   from the home screen without launching the app.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const { widgetInfo, widgetAction, clickAction, clickActionData, renderWidget } = props;

  if (widgetAction === 'WIDGET_UPDATE') {
    await refreshWidgetSnapshotFromServer();
  } else if (widgetAction === 'WIDGET_CLICK') {
    if (clickAction === 'REFRESH_WIDGET') {
      await refreshWidgetSnapshotFromServer();
    } else if (clickAction === 'APPROVE_ITEM' || clickAction === 'REJECT_ITEM') {
      const approvalId =
        typeof clickActionData?.approvalId === 'string' ? clickActionData.approvalId : '';
      if (approvalId) {
        await resolveApprovalInBackground(
          approvalId,
          clickAction === 'APPROVE_ITEM' ? 'approved' : 'rejected',
        );
      }
    }
  }

  switch (widgetInfo.widgetName) {
    case 'MuseOrb':
      renderWidget(renderMuseOrbWidget(widgetAction) as never);
      break;
    case 'ApprovalCenter':
      renderWidget(renderApprovalCenterWidget(widgetAction) as never);
      break;
    case 'QuickAsk':
      renderWidget(renderQuickAskWidget(widgetAction) as never);
      break;
    case 'GoalProgress':
      renderWidget(renderGoalWidget(widgetAction) as never);
      break;
    case 'DailyBriefing':
      renderWidget(renderBriefingWidget(widgetAction) as never);
      break;
    default:
      break;
  }
}