export const Colors = {
  light: {
    bgCanvas: '#FFFFFF',
    bgSubtle: '#F6F7F9',
    bgSurface: '#FFFFFF',
    bgSurfaceElevated: '#F1F3F6',
    borderSubtle: '#EAECEF',
    borderStrong: '#D4D8DF',
    textPrimary: '#111318',
    textSecondary: '#5B6270',
    textTertiary: '#8E96A4',
    // Muse blue per the interaction spec; was charcoal (#111318), which read
    // as a generic "black button" instead of the brand.
    bubbleUserBg: '#007AFF',
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: '#F3F4F6',
    bubbleAgentText: '#111318',
    accentPrimary: '#0064E0',
    accentSoft: '#EBF3FF',
    statusRunning: '#10B981',
    statusWarning: '#F59E0B',
    statusDanger: '#EF4444',
  },
  dark: {
    bgCanvas: '#0B0C0F',
    bgSubtle: '#12141A',
    bgSurface: '#181B22',
    bgSurfaceElevated: '#222631',
    borderSubtle: '#262B36',
    borderStrong: '#3A4152',
    textPrimary: '#F3F5F8',
    textSecondary: '#9CA3AF',
    textTertiary: '#6B7280',
    bubbleUserBg: '#2563EB',
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: '#1C2029',
    bubbleAgentText: '#F3F5F8',
    accentPrimary: '#3B82F6',
    accentSoft: '#172554',
    statusRunning: '#34D399',
    statusWarning: '#FBBF24',
    statusDanger: '#F87171',
  },
  // Single brand hue. Depth comes from shading/opacity, never from mixing hues.
  museOrbColor: '#0A6BFF',
} as const;

export type Palette = typeof Colors.light | typeof Colors.dark;

export const Typography = {
  pageTitle: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.5 },
  headerTitle: { fontSize: 16, lineHeight: 20, fontWeight: '600' as const },
  headerStatus: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
  bodyChat: { fontSize: 15.5, lineHeight: 22, fontWeight: '400' as const },
  cardTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600' as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
} as const;

export const Spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;

export const Radius = {
  sm: 10,
  md: 16,
  bubble: 20,
  bubbleTail: 6,
  card: 20,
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
