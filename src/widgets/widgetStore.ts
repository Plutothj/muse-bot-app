import { Appearance } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

/**
 * Snapshot the widgets read from.
 *
 * Widgets run outside the React tree (a headless task, possibly while the app is
 * dead), so they cannot subscribe to zustand. The store keeps a small,
 * synchronous snapshot in MMKV, written whenever relevant state changes.
 */
const mmkv = createMMKV({ id: 'muse-widget' });

export type WidgetSnapshot = {
  statusText: string;
  agentState: 'idle' | 'thinking' | 'working' | 'waiting_approval';
  pendingApprovals: Array<{ id: string; title: string; service: string; risk: 'medium' | 'high' }>;
  activeRun: { label: string; progress?: number } | null;
  nextEvent: { title: string; at: string } | null;
  goals: Array<{ id: string; title: string; progress: number; done: number; total: number }>;
  briefing: { title: string; bullets: string[] } | null;
  updatedAt: string;
};

const KEY = 'snapshot';

export const EMPTY_SNAPSHOT: WidgetSnapshot = {
  statusText: '在线 · 随时待命',
  agentState: 'idle',
  pendingApprovals: [],
  activeRun: null,
  nextEvent: null,
  goals: [],
  briefing: null,
  updatedAt: new Date(0).toISOString(),
};

export function readWidgetSnapshot(): WidgetSnapshot {
  try {
    const raw = mmkv.getString(KEY);
    if (!raw) return EMPTY_SNAPSHOT;
    return { ...EMPTY_SNAPSHOT, ...(JSON.parse(raw) as Partial<WidgetSnapshot>) };
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

export function writeWidgetSnapshot(patch: Partial<WidgetSnapshot>): void {
  try {
    const next = { ...readWidgetSnapshot(), ...patch, updatedAt: new Date().toISOString() };
    mmkv.set(KEY, JSON.stringify(next));
  } catch {
    // A widget snapshot is a cache; failing to write it must not break the app.
  }
}

export function isWidgetDark(): boolean {
  return Appearance.getColorScheme() === 'dark';
}

/** Palette mirror aligned with `src/theme/tokens.ts` and `src/theme/flat.tsx`. */
export const WIDGET_COLORS = {
  light: {
    surface: '#FFFFFF',
    surfaceSubtle: '#F6F7F9',
    surfaceIce: '#EFF6FF',
    text: '#111318',
    textSecondary: '#5B6270',
    textTertiary: '#7A8394',
    border: '#EAECEF',
    borderAccent: '#D6E6FF',
    primary: '#0064E0',
    orb: '#0A6BFF',
    primarySoft: '#EBF3FF',
    chip: '#F2F5F9',
    track: '#E6EAF0',
    success: '#0F9D6E',
    successSoft: '#E8F7F1',
    warning: '#C97A00',
    warningSoft: '#FEF4E2',
    danger: '#D92D20',
    dangerSoft: '#FEECEB',
  },
  dark: {
    surface: '#13161D',
    surfaceSubtle: '#1D212C',
    surfaceIce: '#162038',
    text: '#F3F5F8',
    textSecondary: '#A1A9B8',
    textTertiary: '#7A8394',
    border: '#252A36',
    borderAccent: '#253963',
    primary: '#3B82F6',
    orb: '#2563EB',
    primarySoft: '#172554',
    chip: '#1D212C',
    track: '#252A36',
    success: '#34D399',
    successSoft: '#113026',
    warning: '#FBBF24',
    warningSoft: '#33240B',
    danger: '#F87171',
    dangerSoft: '#381717',
  },
} as const;

export function widgetTheme(dark: boolean = isWidgetDark()) {
  return dark ? WIDGET_COLORS.dark : WIDGET_COLORS.light;
}