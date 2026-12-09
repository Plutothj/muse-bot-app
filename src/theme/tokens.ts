/**
 * Muse design tokens — strictly mirroring the 「Muse UI 全量设计原型」.
 *
 * Rules from the spec:
 *  - One brand hue (Muse 钴蓝). Depth comes from shading, never from extra hues.
 *  - Four text sizes only: 24 page title / 16 section / 14.5 body / 13 auxiliary.
 *  - 1px hairline dividers, no card-inside-card, no decorative badges.
 *  - Semantic colour only carries meaning (ok / warn / danger).
 */
export const Colors = {
  light: {
    bgCanvas: '#FFFFFF',
    bgSubtle: '#F6F7F9',
    bgSurface: '#FFFFFF',
    bgSurfaceElevated: '#EFF2F6',
    borderSubtle: '#EAECEF',
    borderStrong: '#D4D8DF',
    textPrimary: '#111318',
    textSecondary: '#5B6270',
    textTertiary: '#7A8394',
    // Muse blue per the interaction spec; was charcoal (#111318), which read
    // as a generic "black button" instead of the brand.
    bubbleUserBg: '#0064E0',
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: 'rgba(235, 244, 255, 0.86)',
    bubbleAgentText: '#111318',
    accentPrimary: '#0064E0',
    accentOrb: '#0A6BFF',
    accentSoft: '#EBF3FF',
    statusRunning: '#0F9D6E',
    statusOkSoft: '#E8F7F1',
    statusWarning: '#C97A00',
    statusWarnSoft: '#FEF4E2',
    statusDanger: '#D92D20',
    statusDangerSoft: '#FEECEB',
    scrim: 'rgba(11, 12, 15, 0.44)',
  },
  dark: {
    bgCanvas: '#0B0C0F',
    bgSubtle: '#13161D',
    bgSurface: '#13161D',
    bgSurfaceElevated: '#1D212C',
    borderSubtle: '#252A36',
    borderStrong: '#373F50',
    textPrimary: '#F3F5F8',
    textSecondary: '#A1A9B8',
    textTertiary: '#7A8394',
    bubbleUserBg: '#3B82F6',
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: 'rgba(24, 41, 74, 0.62)',
    bubbleAgentText: '#F3F5F8',
    accentPrimary: '#3B82F6',
    accentOrb: '#2563EB',
    accentSoft: '#172554',
    statusRunning: '#34D399',
    statusOkSoft: 'rgba(16, 185, 129, 0.14)',
    statusWarning: '#FBBF24',
    statusWarnSoft: 'rgba(245, 158, 11, 0.16)',
    statusDanger: '#F87171',
    statusDangerSoft: 'rgba(239, 68, 68, 0.16)',
    scrim: 'rgba(0, 0, 0, 0.66)',
  },
  // Single brand hue. Depth comes from shading/opacity, never from mixing hues.
  museOrbColor: '#0A6BFF',
} as const;

export type Palette = typeof Colors.light | typeof Colors.dark;

export const Typography = {
  /** 页面主标题 24 / 700. */
  pageTitle: { fontSize: 24, lineHeight: 30, fontWeight: '700' as const, letterSpacing: -0.72 },
  /** 区块与列表标题 16 / 600. */
  sectionTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600' as const, letterSpacing: -0.24 },
  headerTitle: { fontSize: 16, lineHeight: 20, fontWeight: '600' as const },
  headerStatus: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  /** 标准正文与选项 14.5 / 400. */
  bodyChat: { fontSize: 14.5, lineHeight: 22, fontWeight: '400' as const },
  /** 列表行标题 14.5 / 500. */
  rowTitle: { fontSize: 14.5, lineHeight: 20, fontWeight: '500' as const },
  cardTitle: { fontSize: 14.5, lineHeight: 20, fontWeight: '600' as const },
  /** 辅助说明与时间 13 / 500. */
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
} as const;

export const Spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;

/** Page gutter is 18 on every screen, per the prototype. */
export const Page = { gutter: 18, bodyGap: 18, bottom: 28 } as const;

export const Radius = {
  sm: 10,
  md: 16,
  lg: 22,
  bubble: 20,
  bubbleTail: 6,
  card: 16,
  sheet: 24,
  dialog: 22,
  composer: 26,
  composerExpanded: 22,
  pill: 9999,
} as const;

export const Shadows = {
  sm: {
    shadowColor: '#0B0C0F',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  md: {
    shadowColor: '#0B0C0F',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 24,
    elevation: 10,
  },
  lg: {
    shadowColor: '#0B0C0F',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.16,
    shadowRadius: 40,
    elevation: 18,
  },
} as const;

export const Motion = {
  spring: { damping: 22, stiffness: 260, mass: 0.9 },
  bubbleIn: { duration: 200 },
} as const;
