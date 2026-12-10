import { createElement as h } from 'react';
import {
  FlexWidget,
  SvgWidget,
  TextWidget,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';

import { isWidgetDark, readWidgetSnapshot, widgetTheme, type WidgetSnapshot } from './widgetStore';

/**
 * Five home-screen widgets styled after Muse's Cobalt Blue + Ice-Blue design system.
 *
 * Improvements over v1:
 * - Auto dark/light theme via `Appearance.getColorScheme()`.
 * - Replaces raw yellow emojis with a crisp SVG Cobalt Blue Muse Orb.
 * - Real 1px hairline borders, subtle ice-blue pills, and proportional progress bars.
 * - True in-place home-screen interactions (`REFRESH_WIDGET`, `APPROVE_ITEM`, `REJECT_ITEM`)
 *   handled in `widgetTaskHandler.ts` without forcing an app launch.
 */

function openUri(path: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams(params).toString();
  // `museapp:///` is the root route (the chat screen); `museapp://` alone has an
  // empty host and does not resolve through expo-router.
  const suffix = path || '/';
  return {
    clickAction: 'OPEN_URI' as const,
    clickActionData: { uri: `museapp://${suffix}${query ? `?${query}` : ''}` },
  };
}

function customAction(action: string, data: Record<string, string> = {}) {
  return {
    clickAction: action,
    clickActionData: data,
  };
}

function buildMuseOrbSvg(state: WidgetSnapshot['agentState'], dark: boolean): string {
  const outerHalo = dark ? 'rgba(59,130,246,0.22)' : 'rgba(10,107,255,0.12)';
  const ringStroke =
    state === 'waiting_approval'
      ? '#F59E0B'
      : state === 'thinking' || state === 'working'
        ? '#60A5FA'
        : 'rgba(255,255,255,0.35)';
  const leftEyeHeight = state === 'thinking' ? 7 : 11;
  const rightEyeHeight = state === 'waiting_approval' ? 7 : 11;

  return `<svg width="64" height="64" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="orbGrad" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#4DA3FF"/>
        <stop offset="55%" stop-color="#0A6BFF"/>
        <stop offset="100%" stop-color="#0047B3"/>
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="30" fill="${outerHalo}"/>
    <circle cx="32" cy="32" r="24" fill="url(#orbGrad)" stroke="${ringStroke}" stroke-width="1.5"/>
    <rect x="23" y="26" width="5" height="${leftEyeHeight}" rx="2.5" fill="#FFFFFF"/>
    <rect x="36" y="26" width="5" height="${rightEyeHeight}" rx="2.5" fill="#FFFFFF"/>
  </svg>`;
}

function shell(children: ReturnType<typeof h>, options: { ice?: boolean; padding?: number } = {}) {
  const dark = isWidgetDark();
  const c = widgetTheme(dark);
  return h(
    FlexWidget,
    {
      style: {
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: options.ice ? c.surfaceIce : c.surface,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: options.ice ? c.borderAccent : c.border,
        padding: options.padding ?? 14,
        flexDirection: 'column',
      },
    },
    children,
  );
}

function refreshBadge() {
  const c = widgetTheme();
  return h(
    FlexWidget,
    {
      ...customAction('REFRESH_WIDGET'),
      style: {
        backgroundColor: c.chip,
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 3,
      },
    },
    h(
      TextWidget,
      { text: '↻ 刷新', style: { fontSize: 10.5, fontWeight: '500', color: c.textSecondary } },
      null,
    ),
  );
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** W1 — Muse 钴蓝伴侣球（2x2）：SVG 呼吸球 + 状态标签 + 一键直达语音。 */
export function renderMuseOrbWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const dark = isWidgetDark();
  const c = widgetTheme(dark);

  const badgeText =
    snapshot.agentState === 'waiting_approval'
      ? `待批准 ${snapshot.pendingApprovals.length}`
      : snapshot.agentState === 'thinking'
        ? '思考中'
        : snapshot.agentState === 'working'
          ? '执行中'
          : '对话 · 语音';

  const badgeBg =
    snapshot.agentState === 'waiting_approval' ? c.warningSoft : c.primarySoft;
  const badgeColor =
    snapshot.agentState === 'waiting_approval' ? c.warning : c.primary;

  return shell(
    h(
      FlexWidget,
      {
        ...openUri('voice'),
        style: {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'space-between',
          flexDirection: 'column',
        },
      },
      h(
        FlexWidget,
        {
          style: {
            width: 'match_parent',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
        },
        h(
          TextWidget,
          { text: 'Muse', style: { fontSize: 12, fontWeight: '700', color: c.text } },
          null,
        ),
        h(
          FlexWidget,
          {
            ...customAction('REFRESH_WIDGET'),
            style: { paddingHorizontal: 4, paddingVertical: 2 },
          },
          h(TextWidget, { text: '↻', style: { fontSize: 12, color: c.textTertiary } }, null),
        ),
      ),
      h(SvgWidget, { svg: buildMuseOrbSvg(snapshot.agentState, dark), style: { width: 58, height: 58 } }, null),
      h(
        FlexWidget,
        {
          style: {
            backgroundColor: badgeBg,
            borderRadius: 999,
            paddingHorizontal: 10,
            paddingVertical: 4,
          },
        },
        h(
          TextWidget,
          {
            text: badgeText,
            maxLines: 1,
            style: { fontSize: 11, fontWeight: '600', color: badgeColor },
          },
          null,
        ),
      ),
    ),
    { ice: true, padding: 12 },
  );
}

/** W2 — 快捷提问（4x1）：高颜值冰蓝胶囊栏。 */
export function renderQuickAskWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const c = widgetTheme();

  const pillBtn = (label: string, path: string, params: Record<string, string> = {}) =>
    h(
      FlexWidget,
      {
        key: `${path}-${label}`,
        ...openUri(path, params),
        style: {
          backgroundColor: c.chip,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: c.border,
          paddingHorizontal: 12,
          paddingVertical: 8,
          marginLeft: 6,
        },
      },
      h(
        TextWidget,
        { text: label, style: { fontSize: 12, fontWeight: '600', color: c.text } },
        null,
      ),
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
          ...openUri('', { focus: 'composer' }),
          style: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: c.primarySoft,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: c.borderAccent,
            paddingHorizontal: 14,
            paddingVertical: 9,
          },
        },
        h(
          FlexWidget,
          {
            style: {
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: c.orb,
              marginRight: 8,
            },
          },
          null,
        ),
        h(
          TextWidget,
          { text: '问 Muse 任何事…', style: { fontSize: 13, fontWeight: '600', color: c.primary } },
          null,
        ),
      ),
      pillBtn('语音', 'voice'),
      pillBtn('拍照', 'chat', { capture: '1' }),
    ),
    { padding: 10 },
  );
}

/** W3 — 今日焦点与审批（4x2）：中低风险支持桌面原地批准/拒绝，空闲时展示下一场日程。 */
export function renderApprovalCenterWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme();
  const pending = snapshot.pendingApprovals.slice(0, 2);

  const header = h(
    FlexWidget,
    {
      style: {
        width: 'match_parent',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
      },
    },
    h(
      FlexWidget,
      { style: { flexDirection: 'row', alignItems: 'center' } },
      h(
        FlexWidget,
        {
          style: {
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: pending.length > 0 ? c.warning : c.orb,
            marginRight: 6,
          },
        },
        null,
      ),
      h(
        TextWidget,
        {
          text: pending.length > 0 ? `待你批准 (${snapshot.pendingApprovals.length})` : '今日焦点',
          style: { fontSize: 13.5, fontWeight: '700', color: c.text },
        },
        null,
      ),
    ),
    refreshBadge(),
  );

  if (pending.length === 0) {
    const focusTitle = snapshot.activeRun?.label
      ? `正在执行：${snapshot.activeRun.label}`
      : snapshot.nextEvent?.title
        ? `下一件事：${snapshot.nextEvent.title}`
        : snapshot.statusText;
    const focusSub = snapshot.nextEvent?.at
      ? `${snapshot.nextEvent.at} · 点击进入对话`
      : `更新于 ${formatShortTime(snapshot.updatedAt) || '刚刚'} · 一切就绪`;

    return shell(
      h(
        FlexWidget,
        {
          ...openUri(''),
          style: { flex: 1, flexDirection: 'column', justifyContent: 'space-between' },
        },
        header,
        h(
          FlexWidget,
          {
            style: {
              backgroundColor: c.surfaceSubtle,
              borderRadius: 14,
              paddingHorizontal: 12,
              paddingVertical: 10,
              flexDirection: 'column',
            },
          },
          h(
            TextWidget,
            {
              text: focusTitle,
              maxLines: 1,
              style: { fontSize: 13, fontWeight: '600', color: c.text },
            },
            null,
          ),
          h(
            TextWidget,
            {
              text: focusSub,
              maxLines: 1,
              style: { fontSize: 11.5, color: c.textSecondary, marginTop: 3 },
            },
            null,
          ),
        ),
      ),
    );
  }

  const rows = pending.map((approval) => {
    const isHigh = approval.risk === 'high';
    return h(
      FlexWidget,
      {
        key: approval.id,
        style: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: c.surfaceSubtle,
          borderRadius: 12,
          paddingHorizontal: 10,
          paddingVertical: 7,
          marginTop: 7,
        },
      },
      h(
        FlexWidget,
        {
          ...openUri('', { approval: approval.id }),
          style: { flex: 1, flexDirection: 'column' },
        },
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
            text: `${approval.service} · ${isHigh ? '高风险需核对' : '可桌面直接批'}`,
            maxLines: 1,
            style: { fontSize: 10.5, color: isHigh ? c.danger : c.textSecondary, marginTop: 1 },
          },
          null,
        ),
      ),
      !isHigh
        ? h(
            FlexWidget,
            {
              ...customAction('REJECT_ITEM', { approvalId: approval.id }),
              style: {
                backgroundColor: c.surface,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: c.border,
                paddingHorizontal: 9,
                paddingVertical: 5,
                marginLeft: 6,
              },
            },
            h(
              TextWidget,
              { text: '拒绝', style: { fontSize: 11, fontWeight: '600', color: c.textSecondary } },
              null,
            ),
          )
        : null,
      h(
        FlexWidget,
        {
          ...(isHigh
            ? openUri('', { approval: approval.id })
            : customAction('APPROVE_ITEM', { approvalId: approval.id })),
          style: {
            backgroundColor: isHigh ? c.dangerSoft : c.primary,
            borderRadius: 999,
            paddingHorizontal: 10,
            paddingVertical: 5,
            marginLeft: 6,
          },
        },
        h(
          TextWidget,
          {
            text: isHigh ? '核对' : '批准',
            style: { fontSize: 11, fontWeight: '700', color: isHigh ? c.danger : '#FFFFFF' },
          },
          null,
        ),
      ),
    );
  });

  return shell(
    h(
      FlexWidget,
      { style: { flex: 1, flexDirection: 'column' } },
      header,
      ...rows,
    ),
  );
}

/** W4 — 目标进度（4x2）：真实比例进度条 + 点击直达目标详情。 */
export function renderGoalWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme();
  const goals = snapshot.goals.slice(0, 2);

  const header = h(
    FlexWidget,
    {
      style: {
        width: 'match_parent',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
      },
    },
    h(TextWidget, { text: '进行中的目标', style: { fontSize: 13.5, fontWeight: '700', color: c.text } }, null),
    refreshBadge(),
  );

  if (goals.length === 0) {
    return shell(
      h(
        FlexWidget,
        {
          ...openUri('goals'),
          style: { flex: 1, flexDirection: 'column', justifyContent: 'space-between' },
        },
        header,
        h(
          TextWidget,
          { text: '还没有进行中的目标，点此新建一个', style: { fontSize: 12.5, color: c.textSecondary } },
          null,
        ),
      ),
    );
  }

  const rows = goals.map((goal) => {
    const pct = Math.max(4, Math.min(100, Math.round(goal.progress)));
    return h(
      FlexWidget,
      {
        key: goal.id,
        ...openUri('goals', { id: goal.id }),
        style: { flexDirection: 'column', marginTop: 10 },
      },
      h(
        FlexWidget,
        { style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' } },
        h(
          FlexWidget,
          { style: { flex: 1 } },
          h(
            TextWidget,
            {
              text: goal.title,
              maxLines: 1,
              style: { fontSize: 12.5, fontWeight: '600', color: c.text },
            },
            null,
          ),
        ),
        h(
          TextWidget,
          {
            text: `${goal.done}/${goal.total} · ${pct}%`,
            style: { fontSize: 11, fontWeight: '600', color: c.primary, marginLeft: 8 },
          },
          null,
        ),
      ),
      h(
        FlexWidget,
        {
          style: {
            height: 5,
            marginTop: 6,
            borderRadius: 3,
            backgroundColor: c.track,
            width: 'match_parent',
            flexDirection: 'row',
          },
        },
        h(FlexWidget, {
          style: {
            flex: pct,
            height: 5,
            borderRadius: 3,
            backgroundColor: c.orb,
          },
        }),
        pct < 100
          ? h(FlexWidget, {
              style: {
                flex: 100 - pct,
                height: 5,
              },
            })
          : null,
      ),
    );
  });

  return shell(
    h(
      FlexWidget,
      { style: { flex: 1, flexDirection: 'column' } },
      header,
      ...rows,
    ),
  );
}

/** W5 — 每日全景简报（4x4）：带冰蓝头栏与下一场日程高亮。 */
export function renderBriefingWidget(_action: WidgetTaskHandlerProps['widgetAction']) {
  const snapshot = readWidgetSnapshot();
  const c = widgetTheme();
  const briefing = snapshot.briefing;

  const header = h(
    FlexWidget,
    {
      style: {
        width: 'match_parent',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
      },
    },
    h(
      FlexWidget,
      {
        style: {
          backgroundColor: c.primarySoft,
          borderRadius: 999,
          paddingHorizontal: 10,
          paddingVertical: 3,
        },
      },
      h(
        TextWidget,
        {
          text: briefing?.title ?? 'Muse 简报',
          maxLines: 1,
          style: { fontSize: 11.5, fontWeight: '700', color: c.primary },
        },
        null,
      ),
    ),
    refreshBadge(),
  );

  if (!briefing) {
    return shell(
      h(
        FlexWidget,
        {
          ...openUri('feed'),
          style: { flex: 1, flexDirection: 'column', justifyContent: 'space-between' },
        },
        header,
        h(
          TextWidget,
          { text: '今日简报暂未生成，点击打开动态流', style: { fontSize: 12.5, color: c.textSecondary } },
          null,
        ),
      ),
    );
  }

  const bullets = briefing.bullets.slice(0, 3).map((line, index) =>
    h(
      FlexWidget,
      {
        key: `b-${index}`,
        style: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8 },
      },
      h(
        FlexWidget,
        {
          style: {
            width: 5,
            height: 5,
            borderRadius: 3,
            backgroundColor: c.orb,
            marginTop: 6,
            marginRight: 8,
          },
        },
        null,
      ),
      h(
        FlexWidget,
        { style: { flex: 1 } },
        h(
          TextWidget,
          {
            text: line,
            maxLines: 2,
            style: { fontSize: 12, lineHeight: 17, color: c.text },
          },
          null,
        ),
      ),
    ),
  );

  return shell(
    h(
      FlexWidget,
      {
        ...openUri('feed'),
        style: { flex: 1, flexDirection: 'column', justifyContent: 'space-between' },
      },
      h(
        FlexWidget,
        { style: { flexDirection: 'column' } },
        header,
        ...bullets,
      ),
      snapshot.nextEvent
        ? h(
            FlexWidget,
            {
              style: {
                backgroundColor: c.surfaceSubtle,
                borderRadius: 12,
                paddingHorizontal: 10,
                paddingVertical: 7,
                marginTop: 10,
              },
            },
            h(
              TextWidget,
              {
                text: `下一件事：${snapshot.nextEvent.title}`,
                maxLines: 1,
                style: { fontSize: 11.5, fontWeight: '600', color: c.primary },
              },
              null,
            ),
          )
        : null,
    ),
  );
}