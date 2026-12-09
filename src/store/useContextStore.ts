import { createMMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { syncProactivityToServer } from '@/src/api/proactivity';
import { defaultSnapshot, mergeSnapshot } from '@/src/services/context/ContextEngine';
import { decideProactive } from '@/src/services/context/ProactiveEngine';
import { scenarios, toEnvelope, type Scenario } from '@/src/services/context/scenarios';
import type {
  ContextEventEnvelope,
  ContextSyncState,
  LiveContextSnapshot,
  ProactiveDecision,
  ProactivityLevel,
  QuietHours,
  SensingSettings,
} from '@/src/types/context';

const mmkv = createMMKV();

const storage = createJSONStorage(() => ({
  getItem: (name: string) => mmkv.getString(name) ?? null,
  setItem: (name: string, value: string) => mmkv.set(name, value),
  removeItem: (name: string) => mmkv.remove(name),
}));

const defaultSettings: SensingSettings = {
  // Never pretend a permission is active on a fresh install: reconcile with
  // real OS grants once permissions are granted (or on boot for existing grants).
  locationPrecision: 'off',
  motion: false,
  health: false,
  device: true,
  calendar: false,
  clipboard: true,
  nfc: false,
  shareIntent: true,
  hiddenMode: false,
};

const defaultQuietHours: QuietHours = { enabled: true, start: '22:30', end: '07:30' };

type ContextState = {
  snapshot: LiveContextSnapshot;
  events: ContextEventEnvelope[];
  decisions: ProactiveDecision[];
  settings: SensingSettings;
  proactivity: ProactivityLevel;
  quietHours: QuietHours;
  shadowMode: boolean;
  lastDelivered: Record<string, number>;
  sync: ContextSyncState;
  simulateScenario: (scenario: Scenario) => ProactiveDecision;
  /** Merges a non-scenario patch (e.g. real health readings) into the snapshot. */
  setSnapshot: (patch: Partial<LiveContextSnapshot>) => void;
  setSettings: (patch: Partial<SensingSettings>) => void;
  setProactivity: (level: ProactivityLevel) => void;
  setQuietHours: (patch: Partial<QuietHours>) => void;
  setShadowMode: (enabled: boolean) => void;
  clearEvents: () => void;
};

export const useContextStore = create<ContextState>()(
  persist(
    (set, get) => ({
      snapshot: defaultSnapshot,
      events: [],
      decisions: [],
      settings: defaultSettings,
      proactivity: 'balanced',
      quietHours: defaultQuietHours,
      shadowMode: false,
      lastDelivered: {},
      sync: { online: true, pending: 0 },
      setSnapshot: (patch) =>
        set((state) => ({ snapshot: mergeSnapshot(state.snapshot, patch) })),
      simulateScenario: (scenario) => {
        const state = get();
        const event = toEnvelope(scenario);
        const snapshot = mergeSnapshot(state.snapshot, scenario.snapshotDelta);
        const decision = decideProactive({
          event,
          snapshot,
          settings: state.settings,
          proactivity: state.proactivity,
          quietHours: state.quietHours,
          lastDelivered: state.lastDelivered,
          onCall: snapshot.device?.call?.inCall === true,
        });
        set({
          snapshot,
          events: [event, ...state.events].slice(0, 200),
          decisions: [decision, ...state.decisions].slice(0, 50),
          lastDelivered:
            decision.suppressed || decision.tier === 0
              ? state.lastDelivered
              : { ...state.lastDelivered, [event.type]: Date.now() },
          // Queue for upload. `sync.pending` used to be decremented here even
          // though nothing was ever sent, so the badge drifted to zero while
          // events accumulated in MMKV.
          sync: {
            ...state.sync,
            pending: Math.min(200, state.events.length + 1),
          },
        });
        // Fire-and-forget: a failed upload keeps the event queued.
        // Required lazily because ContextSync imports this store; a static
        // import would be a cycle evaluated before the store exists.
        void require('@/src/services/context/ContextSync')
          .flushContextEvents()
          .catch(() => undefined);
        return decision;
      },
      setSettings: (patch) =>
        set((state) => ({ settings: { ...state.settings, ...patch } })),
      setProactivity: (proactivity) => {
        set({ proactivity });
        // The cloud gate must see the same level, otherwise it keeps delivering
        // at the old aggressiveness while the UI claims otherwise.
        const { quietHours, shadowMode } = get();
        void syncProactivityToServer({ level: proactivity, quietHours, shadowMode }).catch(
          () => undefined,
        );
      },
      setQuietHours: (patch) => {
        set((state) => ({ quietHours: { ...state.quietHours, ...patch } }));
        const { proactivity, quietHours, shadowMode } = get();
        void syncProactivityToServer({ level: proactivity, quietHours, shadowMode }).catch(
          () => undefined,
        );
      },
      setShadowMode: (shadowMode) => {
        set({ shadowMode });
        const { proactivity, quietHours } = get();
        void syncProactivityToServer({ level: proactivity, quietHours, shadowMode }).catch(
          () => undefined,
        );
      },
      clearEvents: () => set({ events: [], decisions: [], lastDelivered: {} }),
    }),
    { name: 'muse-context', storage },
  ),
);

export { scenarios };
