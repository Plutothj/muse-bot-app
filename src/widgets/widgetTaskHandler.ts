import type { WidgetTaskHandlerProps } from 'react-native-android-widget';

import {
  renderApprovalCenterWidget,
  renderBriefingWidget,
  renderGoalWidget,
  renderMuseOrbWidget,
  renderQuickAskWidget,
} from './renderers';

/**
 * Headless widget task handler.
 *
 * Android calls this when a widget needs rendering: added, resized, periodic
 * update, or a click inside the widget. It runs outside the React tree (possibly
 * with no app UI alive), so it only reads the synchronous MMKV snapshot.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const { widgetInfo, widgetAction, renderWidget } = props;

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
