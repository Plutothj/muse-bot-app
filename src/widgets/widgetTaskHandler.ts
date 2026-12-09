import type { WidgetTaskHandlerProps } from 'react-native-android-widget';

import {
  renderApprovalCenterWidget,
  renderBriefingWidget,
  renderGoalWidget,
  renderMuseOrbWidget,
  renderQuickAskWidget,
} from './renderers';
import { refreshWidgetSnapshotFromServer } from './widgetSnapshotSync';

/**
 * Headless widget task handler.
 *
 * Android calls this when a widget needs rendering: added, resized, periodic
 * update, or a click inside it. It runs outside the React tree — possibly with
 * no app UI alive — so the MMKV snapshot is the only state available
 * synchronously.
 *
 * That snapshot used to be written exclusively by the running app, so a widget
 * showed whatever was true the last time the app was open. A stale approval
 * count is exactly the kind of wrong that teaches someone to ignore the widget.
 * A periodic update now tops it up from `/v1/widget/snapshot` first; a failed
 * fetch keeps the cached values.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const { widgetInfo, widgetAction, renderWidget } = props;

  // Only the periodic refresh goes to the network. `WIDGET_ADDED` and clicks
  // must render immediately — a spinner on "add widget" reads as a broken app.
  if (widgetAction === 'WIDGET_UPDATE') {
    await refreshWidgetSnapshotFromServer();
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
      // A name the JS side does not know means the manifest and bundle disagree;
      // rendering nothing beats crashing the host process.
      break;
  }
}
