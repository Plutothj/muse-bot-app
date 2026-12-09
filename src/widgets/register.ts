import { Platform } from 'react-native';

import { requestWidgetUpdate } from 'react-native-android-widget';

import {
  renderApprovalCenterWidget,
  renderBriefingWidget,
  renderGoalWidget,
  renderMuseOrbWidget,
  renderQuickAskWidget,
} from './renderers';
import { widgetTaskHandler } from './widgetTaskHandler';

/**
 * Wires the widget task handler and exposes a refresh helper.
 *
 * Registration is Android-only and must not run on web: the module's native side
 * is absent there and the import would throw.
 */
let registered = false;

export function registerWidgets(): void {
  if (Platform.OS !== 'android' || registered) return;
  registered = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { registerWidgetTaskHandler } = require('react-native-android-widget');
    registerWidgetTaskHandler(widgetTaskHandler);
  } catch (error) {
    console.warn('[widget] task handler registration failed', error);
  }
}

/** Widget name → renderer, for the refresh below. */
const RENDERERS = {
  MuseOrb: renderMuseOrbWidget,
  QuickAsk: renderQuickAskWidget,
  ApprovalCenter: renderApprovalCenterWidget,
  GoalProgress: renderGoalWidget,
  DailyBriefing: renderBriefingWidget,
} as const;

type WidgetName = keyof typeof RENDERERS;

/**
 * Re-renders the widgets that show the state that just changed.
 *
 * `requestWidgetUpdate` is the library's recommended path: it asks the launcher
 * to render on our behalf, so a widget that is not on the home screen costs
 * nothing.
 */
export async function refreshWidgets(names?: WidgetName[]): Promise<void> {
  if (Platform.OS !== 'android') return;
  const targets = (names ?? (Object.keys(RENDERERS) as WidgetName[])) as WidgetName[];
  for (const name of targets) {
    try {
      await requestWidgetUpdate({
        widgetName: name,
        renderWidget: (info) => RENDERERS[name](undefined as never) as never,
        widgetNotFound: () => undefined,
      });
    } catch {
      // A widget that is not placed must not surface an error.
    }
  }
}
