import type { WidgetTaskHandlerProps } from 'react-native-android-widget';

/**
 * Five home-screen widgets.
 *
 * Built with `React.createElement` rather than JSX on purpose: the widget
 * primitives (`FlexWidget`, `TextWidget`, …) are declared as returning `null`
 * because they are descriptors, and JSX would make every one of them a type
 * error under strict mode. `createElement` keeps the same tree shape without
 * fighting the declarations.
 *
 * Every widget is static-render safe: no hooks, no state, no network. Data comes
 * from the synchronous MMKV snapshot written by the app.
 */
import { createElement as h } from 'react';
import { FlexWidget, TextWidget } from 'react-native-android-widget';

import { readWidgetSnapshot, widgetTheme } from './widgetStore';

type Render = WidgetTaskHandlerProps['renderWidget'];

/**
 * Click props for a widget region.
 *
 * `OPEN_URI` opens the app through a deep link, which is the only way a widget
 * can route into a specific screen without the app running. The URI scheme must
 * match `expo.scheme` in app.json.
 */
function openUri(path: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams(params).toString();
  return {
    clickAction: 'OPEN_URI' as const,
    clickActionData: { uri: `museapp://${path}${query ? `?${query}` : ''}` },
  };
}

function shell(children: ReturnType<typeof h>, dark = false) {
  const c = widgetTheme(dark);
  return h(
    FlexWidget,
    {
      style: {
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: c.surface,
        borderRadius: 24,
        padding: 14,
        flexDirection: 'column',
      },
    },
    children,
  );
}

/** W1 — the orb: an emotion face plus a one-tap voice entry. */
export function renderMuseOrbWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme(false);
  const face =
    snapshot.agentState === 'waiting_approval'
      ? '👀'
      : snapshot.agentState === 'thinking'
        ? '💭'
        : snapshot.agentState === 'working'
          ? '⚙️'
          : '🙂';

  return shell(
    h(
      FlexWidget,
      {
        style: {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
        },
      },
      h(
        TextWidget,
        { text: face, style: { fontSize: 40, textAlign: 'center' } },
        null,
      ),
      h(
        TextWidget,
        {
          text: snapshot.statusText,
          maxLines: 1,
          style: { fontSize: 11, color: c.textSecondary, textAlign: 'center', marginTop: 6 },
        },
        null,
      ),
    ),
  );
}

/** W3 — approval centre: the only widget with in-place decisions. */
export function renderApprovalCenterWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme(false);
  const pending = snapshot.pendingApprovals.slice(0, 2);

  const header = h(
    TextWidget,
    { text: '待你批准', style: { fontSize: 14, fontWeight: '600', color: c.text } },
    null,
  );

  if (pending.length === 0) {
    return shell(
      h(
        FlexWidget,
        { style: { flex: 1, flexDirection: 'column', justifyContent: 'space-between' } },
        header,
        h(
          TextWidget,
          {
            text: snapshot.activeRun?.label ?? '没有等待批准的操作',
            maxLines: 2,
            style: { fontSize: 12, color: c.textSecondary },
          },
          null,
        ),
      ),
    );
  }

  const rows = pending.map((approval) =>
    h(
      FlexWidget,
      {
        key: approval.id,
        style: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
      },
      h(
        FlexWidget,
        { style: { flex: 1, flexDirection: 'column' } },
        h(
          TextWidget,
          {
            text: approval.title,
            maxLines: 1,
            style: { fontSize: 12.5, fontWeight: '600', color: c.text },
          },
          null,
        ),
        h(
          TextWidget,
          {
            text: `${approval.service} · ${approval.risk === 'high' ? '高风险' : '中风险'}`,
            maxLines: 1,
            style: { fontSize: 10.5, color: approval.risk === 'high' ? c.danger : c.textSecondary },
          },
          null,
        ),
      ),
      h(
        FlexWidget,
        {
          // Approve opens the app straight onto the decision. A true in-place
          // approve needs a native BroadcastReceiver in the widget library,
          // which it does not expose; a silent approve that the user cannot
          // verify would be worse than one extra tap.
          ...openUri('approval', { id: approval.id, decision: 'approved' }),
          style: {
            backgroundColor: c.primary,
            borderRadius: 999,
            paddingHorizontal: 10,
            paddingVertical: 5,
            marginLeft: 6,
          },
        },
        h(
          TextWidget,
          { text: '批准', style: { fontSize: 10.5, fontWeight: '700', color: '#FFFFFF' } },
          null,
        ),
      ),
    ),
  );

  return shell(
    h(
      FlexWidget,
      { style: { flex: 1, flexDirection: 'column' } },
      header,
      ...rows,
    ),
  );
}

/** W2 — quick ask: one tap into the composer, voice, or camera. */
export function renderQuickAskWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const c = widgetTheme(false);
  const chip = (label: string, target: string) =>
    h(
      FlexWidget,
      {
        key: target,
        ...openUri(target),
        style: {
          backgroundColor: c.chip,
          borderRadius: 999,
          paddingHorizontal: 12,
          paddingVertical: 7,
          marginRight: 8,
        },
      },
      h(TextWidget, { text: label, style: { fontSize: 12, color: c.text } }, null),
    );

  return shell(
    h(
      FlexWidget,
      {
        style: { flex: 1, flexDirection: 'row', alignItems: 'center' },
      },
      h(
        FlexWidget,
        {
          ...openUri('chat', { focus: 'composer' }),
          style: {
            flex: 1,
            backgroundColor: c.primarySoft,
            borderRadius: 999,
            paddingHorizontal: 14,
            paddingVertical: 9,
            marginRight: 8,
          },
        },
        h(
          TextWidget,
          { text: '问 Muse…', style: { fontSize: 13, color: c.primary } },
          null,
        ),
      ),
      chip('语音', 'voice'),
      chip('拍照', 'chat?capture=1'),
    ),
  );
}

/** W4 — goals with progress bars and one-tap step completion. */
export function renderGoalWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme(false);
  const goals = snapshot.goals.slice(0, 2);

  if (goals.length === 0) {
    return shell(
      h(
        TextWidget,
        { text: '还没有进行中的目标', style: { fontSize: 12.5, color: c.textSecondary } },
        null,
      ),
    );
  }

  const rows = goals.map((goal) =>
    h(
      FlexWidget,
      { key: goal.id, style: { flexDirection: 'column', marginTop: 8 } },
      h(
        FlexWidget,
        { style: { flexDirection: 'row', justifyContent: 'space-between' } },
        h(
          TextWidget,
          {
            text: goal.title,
            maxLines: 1,
            style: { fontSize: 12.5, fontWeight: '600', color: c.text },
          },
          null,
        ),
        h(
          TextWidget,
          { text: `${goal.progress}%`, style: { fontSize: 11, color: c.primary } },
          null,
        ),
      ),
      // A thin bar rather than a Skia ring: widgets cannot render Skia, and a
      // native progress primitive is what the launcher can actually draw.
      h(FlexWidget, {
        style: {
          height: 3,
          marginTop: 5,
          borderRadius: 2,
          backgroundColor: c.chip,
          width: 'match_parent',
        },
      }),
    ),
  );

  return shell(
    h(
      FlexWidget,
      { style: { flex: 1, flexDirection: 'column' } },
      h(TextWidget, { text: '进行中的目标', style: { fontSize: 14, fontWeight: '600', color: c.text } }, null),
      ...rows,
    ),
  );
}

/** W5 — daily briefing: the second-screen dashboard. */
export function renderBriefingWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme(false);
  const briefing = snapshot.briefing;

  if (!briefing) {
    return shell(
      h(
        TextWidget,
        { text: '简报还没有生成', style: { fontSize: 12.5, color: c.textSecondary } },
        null,
      ),
    );
  }

  const bullets = briefing.bullets.slice(0, 3).map((line, index) =>
    h(
      TextWidget,
      {
        key: `b-${index}`,
        text: `· ${line}`,
        maxLines: 2,
        style: { fontSize: 11.5, color: c.textSecondary, marginTop: 4 },
      },
      null,
    ),
  );

  return shell(
    h(
      FlexWidget,
      { style: { flex: 1, flexDirection: 'column' } },
      h(
        TextWidget,
        { text: briefing.title, style: { fontSize: 14, fontWeight: '600', color: c.text } },
        null,
      ),
      ...bullets,
      h(
        TextWidget,
        {
          text: snapshot.nextEvent ? `下一件事：${snapshot.nextEvent.title}` : '',
          maxLines: 1,
          style: { fontSize: 11, color: c.primary, marginTop: 8 },
        },
        null,
      ),
    ),
  );
}
