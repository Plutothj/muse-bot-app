import { createMMKV } from 'react-native-mmkv';

/**
 * Ring buffer of recent app events for diagnostics.
 *
 * 500 entries is enough to cover the minutes before a user reports a bug, and
 * small enough to serialize into an export without stalling the UI. Stored in
 * its own MMKV instance so clearing logs never touches the app store.
 */
const mmkv = createMMKV({ id: 'muse-diagnostics' });

const KEY = 'events';
const MAX_ENTRIES = 500;

export type DiagnosticLevel = 'debug' | 'info' | 'warn' | 'error';

export type DiagnosticEvent = {
  at: string;
  level: DiagnosticLevel;
  scope: string;
  message: string;
  data?: unknown;
};

let buffer: DiagnosticEvent[] = load();

function load(): DiagnosticEvent[] {
  try {
    const raw = mmkv.getString(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DiagnosticEvent[]) : [];
  } catch {
    return [];
  }
}

function persist(): void {
  try {
    mmkv.set(KEY, JSON.stringify(buffer));
  } catch {
    // Losing a log line must never break the app.
  }
}

function push(level: DiagnosticLevel, scope: string, message: string, data?: unknown): void {
  buffer.push({
    at: new Date().toISOString(),
    level,
    scope,
    message,
    // Snapshotted through JSON so a live object reference cannot mutate later.
    data: data === undefined ? undefined : safeClone(data),
  });
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(buffer.length - MAX_ENTRIES);
  persist();
}

function safeClone(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

export const diagnostics = {
  debug: (scope: string, message: string, data?: unknown) => push('debug', scope, message, data),
  info: (scope: string, message: string, data?: unknown) => push('info', scope, message, data),
  warn: (scope: string, message: string, data?: unknown) => push('warn', scope, message, data),
  error: (scope: string, message: string, data?: unknown) => push('error', scope, message, data),
  all: (): DiagnosticEvent[] => [...buffer],
  clear: (): void => {
    buffer = [];
    persist();
  },
};
