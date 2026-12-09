import { createMMKV } from 'react-native-mmkv';

/**
 * Snapshot the widgets read from.
 *
 * Widgets run outside the React tree (a headless task, possibly while the app is
 * dead), so they cannot subscribe to zustand. The store keeps a deliberately
 * small, synchronous snapshot in its own MMKV instance, written whenever the
 * relevant state changes.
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

/** Palette mirror: widgets cannot read the theme context either. */
export const WIDGET_COLORS = {
  light: {
    surface: '#FFFFFF',
    text: '#111318',
    textSecondary: '#5B6270',
    textTertiary: '#8E96A4',
    border: 'rgba(15,23,42,0.06)',
    primary: '#0064E0',
    primarySoft: '#EBF3FF',
    chip: '#F4F6FA',
    success: '#10B981',
    warning: '#D97706',
    danger: '#EF4444',
  },
  dark: {
    surface: '#12141A',
    text: '#F3F5F8',
    textSecondary: '#9CA3AF',
    textTertiary: '#6B7280',
    border: 'rgba(255,255,255,0.10)',
    primary: '#3B82F6',
    primarySoft: '#15233A',
    chip: '#1D2027',
    success: '#34D399',
    warning: '#FBBF24',
    danger: '#F87171',
  },
} as const;

export function widgetTheme(dark: boolean) {
  return dark ? WIDGET_COLORS.dark : WIDGET_COLORS.light;
}
