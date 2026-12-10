import { createMMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';

export type LocalRuntimeStatus = 'idle_unloaded' | 'loading' | 'loaded_ready' | 'inferring';

export type LocalRunLogEntry = {
  id: string;
  at: string;
  taskKind: string;
  triggerSource: string;
  engine: 'slm' | 'embedding' | 'l0' | 'error' | 'skipped';
  modelId?: string;
  modelName?: string;
  elapsedMs: number;
  status: 'ok' | 'fallback' | 'error' | 'skipped';
  inputPreview: string;
  outputPreview: string;
  reason?: string;
};

type TelemetryState = {
  runtimeStatus: LocalRuntimeStatus;
  loadedSlmId: string | null;
  loadedEmbId: string | null;
  currentTask: string | null;
  idleReleaseAt: number | null;
  lastError: string | null;
  logs: LocalRunLogEntry[];

  setRuntimeStatus: (patch: Partial<Omit<TelemetryState, 'logs' | 'setRuntimeStatus' | 'recordRunLog' | 'clearRunLogs'>>) => void;
  recordRunLog: (entry: Omit<LocalRunLogEntry, 'id' | 'at'>) => void;
  clearRunLogs: () => void;
};

const MAX_LOGS = 50;

let mmkvInstance: ReturnType<typeof createMMKV> | null = null;
function mmkv() {
  if (!mmkvInstance) {
    mmkvInstance = createMMKV({ id: 'muse-local-ai-telemetry' });
  }
  return mmkvInstance;
}

const storage: StateStorage = {
  getItem: (name) => mmkv().getString(name) ?? null,
  setItem: (name, value) => mmkv().set(name, value),
  removeItem: (name) => {
    mmkv().remove(name);
  },
};

export const useLocalAITelemetry = create<TelemetryState>()(
  persist(
    (set) => ({
      runtimeStatus: 'idle_unloaded',
      loadedSlmId: null,
      loadedEmbId: null,
      currentTask: null,
      idleReleaseAt: null,
      lastError: null,
      logs: [],

      setRuntimeStatus: (patch) => set((state) => ({ ...state, ...patch })),

      recordRunLog: (entry) =>
        set((state) => {
          const item: LocalRunLogEntry = {
            ...entry,
            id: `lrun-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            at: new Date().toISOString(),
          };
          return {
            logs: [item, ...state.logs].slice(0, MAX_LOGS),
          };
        }),

      clearRunLogs: () => set({ logs: [] }),
    }),
    {
      name: 'muse-local-ai-telemetry-v1',
      storage: createJSONStorage(() => storage),
      // Only persist the execution log ring buffer; live RAM residency starts unloaded on app boot.
      partialize: (state) => ({ logs: state.logs }),
    },
  ),
);
