import * as Pedometer from 'expo-sensors/build/Pedometer';
import { Platform } from 'react-native';

import { useContextStore } from '@/src/store/useContextStore';
import type { ActivityType, LiveContextSnapshot } from '@/src/types/context';
import { inferActivity } from './activityInference';

/**
 * Step counting and activity inference.
 *
 * The snapshot used to carry `todaySteps: 0` and `currentActivity: 'unknown'`
 * forever, which made every downstream rule that depends on movement useless —
 * including the sedentary reminders and the "started running, update the goal"
 * flow.
 *
 * Platform reality check: `watchStepCount` does NOT deliver updates in the
 * background on either platform, and `getStepCountAsync` only works on iOS. So:
 *   - iOS: ask the pedometer for today's window, which works after the fact;
 *   - Android: accumulate foreground deltas and persist the total ourselves,
 *     because the native counter cannot be queried retroactively.
 */

const STEPS_KEY = 'muse-steps';
const LAST_SAMPLE_KEY = 'muse-steps-last';

/**
 * Accumulated steps for one calendar day, kept outside the snapshot so a
 * process restart does not zero the total.
 *
 * Deliberately no `baseline`: `expo-sensors`' `watchStepCount` delivers deltas,
 * not the platform's raw `TYPE_STEP_COUNTER` value, so there is no
 * reboot jump to correct for. A field that implied otherwise sat unused here.
 */
type StepLedger = { dayKey: string; steps: number };

function todayKey(): string {
  return new Date().toLocaleDateString('en-CA');
}

function readLedger(): StepLedger | null {
  try {
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    const store = createMMKV({ id: 'muse-sensors' });
    const raw = store.getString(STEPS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StepLedger;
    // A new day starts a new count.
    if (parsed.dayKey !== todayKey()) return { dayKey: todayKey(), steps: 0 };
    return parsed;
  } catch {
    return null;
  }
}

function writeLedger(ledger: StepLedger): void {
  try {
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    createMMKV({ id: 'muse-sensors' }).set(STEPS_KEY, JSON.stringify(ledger));
  } catch {
    // Persistence is a convenience; the count still exists in memory.
  }
}

let ledger: StepLedger = readLedger() ?? { dayKey: todayKey(), steps: 0 };

// Pure cadence logic lives in activityInference.ts so it can be tested without
// pulling in the native pedometer module.
export { inferActivity } from './activityInference';

/**
 * Samples today's total and writes the motion block into the snapshot.
 * Returns the patch so callers can log or forward it.
 */
export async function syncMotionSnapshot(): Promise<{
  ok: boolean;
  patch: Partial<LiveContextSnapshot>;
  message: string;
}> {
  if (Platform.OS === 'web') {
    return { ok: false, patch: {}, message: 'Web 预览无法读取计步器' };
  }

  const available = await Pedometer.isAvailableAsync().catch(() => false);
  if (!available) {
    return { ok: false, patch: {}, message: '此设备没有计步传感器' };
  }

  let todaySteps = ledger.steps;

  if (Platform.OS === 'ios') {
    // iOS can answer "steps today" retroactively; Android cannot.
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    try {
      const result = await Pedometer.getStepCountAsync(start, new Date());
      if (typeof result.steps === 'number' && result.steps >= 0) {
        todaySteps = result.steps;
        ledger = { dayKey: todayKey(), steps: todaySteps };
        writeLedger(ledger);
      }
    } catch {
      // Fall back to the accumulated count below.
    }
  }

  const state = useContextStore.getState();
  const previousSteps = state.snapshot.motion?.todaySteps ?? 0;
  const delta = Math.max(0, todaySteps - previousSteps);

  // Recent movement implies the user is not sedentary right now.
  const wasSedentary = state.snapshot.motion?.sedentaryMinutes ?? 0;
  const sedentaryMinutes = delta > 20 ? 0 : wasSedentary;

  const patch: Partial<LiveContextSnapshot> = {
    motion: {
      ...state.snapshot.motion,
      currentActivity: inferActivity(delta, delta > 0),
      activityConfidence: 'medium',
      todaySteps,
      sedentaryMinutes,
    },
  };

  useContextStore.setState((prev) => ({
    snapshot: { ...prev.snapshot, ...patch, updatedAt: new Date().toISOString() },
  }));

  return {
    ok: true,
    patch,
    message: `今日 ${todaySteps} 步 · ${patch.motion?.currentActivity ?? 'unknown'}`,
  };
}

/**
 * Foreground step subscription.
 *
 * Returns an unsubscribe function. Call it while the app is active; Android
 * cannot report steps for periods the app was not running, so accumulating here
 * is the only way to get a daily total on that platform.
 */
export function startStepAccumulator(): () => void {
  if (Platform.OS === 'web') return () => undefined;

  let subscription: { remove: () => void } | null = null;

  void (async () => {
    const available = await Pedometer.isAvailableAsync().catch(() => false);
    if (!available) return;

    subscription = Pedometer.watchStepCount((result) => {
      // `result.steps` is the delta since the last callback, not a total.
      const delta = Number(result.steps ?? 0);
      if (delta <= 0) return;

      // Roll over before accumulating. `ledger` is loaded once at module eval,
      // so an app that stayed alive past midnight (or was backgrounded over it)
      // would otherwise keep adding today's steps onto yesterday's total.
      // Crossing the boundary attributes this delta to the new day, which is the
      // closest a delta-only counter can get.
      const today = todayKey();
      if (ledger.dayKey !== today) {
        ledger = { dayKey: today, steps: 0 };
      }

      ledger = { ...ledger, steps: ledger.steps + delta };
      writeLedger(ledger);

      const state = useContextStore.getState();
      const current = state.snapshot.motion;
      useContextStore.setState((prev) => ({
        snapshot: {
          ...prev.snapshot,
          motion: {
            ...current,
            todaySteps: ledger.steps,
            currentActivity: inferActivity(delta * 12, true),
            activityConfidence: 'medium',
            sedentaryMinutes: 0,
          },
          updatedAt: new Date().toISOString(),
        },
      }));
    });
  })().catch((error) => console.warn('[motion] step subscription failed', error));

  return () => subscription?.remove();
}

/** Resets today's counter (the ledger also self-resets on a new day). */
export function resetStepLedger(): void {
  ledger = { dayKey: todayKey(), steps: 0 };
  writeLedger(ledger);
}
