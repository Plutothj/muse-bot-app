import * as Pedometer from 'expo-sensors/build/Pedometer';
import { Platform } from 'react-native';

import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import {
  getNativeMotionSnapshot,
  sampleForegroundPosture,
  startNativeMotionMonitor,
  stopNativeMotionMonitor,
  subscribeNativeMotionUpdates,
  type NativeMotionSnapshot,
} from '@/src/services/device/nativeAgent';
import { useContextStore } from '@/src/store/useContextStore';
import type { ActivityType, LiveContextSnapshot } from '@/src/types/context';
import { inferActivity } from './activityInference';

/**
 * Ultra-low-power motion, step & user-state tracker.
 *
 * Android path (preferred):
 *  - Uses hardware Sensor Hub `TYPE_STEP_COUNTER` (60s batching) + one-shot
 *    `TYPE_SIGNIFICANT_MOTION` via `NativeMotionSensor.kt`.
 *  - NEVER polls raw `Accelerometer` in the background (strictly obeying battery
 *    red lines); only runs an explicit 1.2s foreground posture burst when asked.
 *  - Tracks a persistent boot-baseline ledger so steps taken while the app is
 *    backgrounded or the screen is off are accurately counted when next sampled.
 *  - Fuses step cadence + `car_bluetooth` audio + movement state to recognize
 *    `stationary | walking | running | automotive | cycling` and emit semantic
 *    state transitions (`health.sedentary_alert`, `activity.ended`, `parking.detected`).
 *
 * iOS path:
 *  - Uses CoreMotion `Pedometer.getStepCountAsync` + foreground `watchStepCount`.
 */

const STEPS_KEY = 'muse-steps-v2';
const STATE_KEY = 'muse-motion-state';

type StepLedger = {
  dayKey: string;
  steps: number;
  /** Hardware TYPE_STEP_COUNTER value when this ledger was last anchored. */
  lastBootCounter?: number;
};

type MotionTransitionState = {
  lastActiveMoveAt: number;
  lastSedentaryAlertAt: number;
  activeSessionKind: 'walking' | 'running' | 'automotive' | null;
  activeSessionStartAt: number;
  activeSessionStartSteps: number;
  lastAutomotiveAt: number;
  lastParkingEmitAt: number;
};

function todayKey(): string {
  return new Date().toLocaleDateString('en-CA');
}

function kvStore() {
  const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
  return createMMKV({ id: 'muse-sensors' });
}

function readLedger(): StepLedger {
  try {
    const raw = kvStore().getString(STEPS_KEY);
    if (!raw) return { dayKey: todayKey(), steps: 0 };
    const parsed = JSON.parse(raw) as StepLedger;
    if (parsed.dayKey !== todayKey()) {
      return { dayKey: todayKey(), steps: 0, lastBootCounter: parsed.lastBootCounter };
    }
    return parsed;
  } catch {
    return { dayKey: todayKey(), steps: 0 };
  }
}

function writeLedger(next: StepLedger): void {
  try {
    kvStore().set(STEPS_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal.
  }
}

function readTransitionState(): MotionTransitionState {
  const fallback: MotionTransitionState = {
    lastActiveMoveAt: Date.now(),
    lastSedentaryAlertAt: 0,
    activeSessionKind: null,
    activeSessionStartAt: 0,
    activeSessionStartSteps: 0,
    lastAutomotiveAt: 0,
    lastParkingEmitAt: 0,
  };
  try {
    const raw = kvStore().getString(STATE_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<MotionTransitionState>) } : fallback;
  } catch {
    return fallback;
  }
}

function writeTransitionState(next: MotionTransitionState): void {
  try {
    kvStore().set(STATE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal.
  }
}

let ledger: StepLedger = readLedger();
let motionState: MotionTransitionState = readTransitionState();

export { inferActivity } from './activityInference';

/** Reconciles a hardware `TYPE_STEP_COUNTER` cumulative reading into today's step total. */
function applyBootCounter(totalSinceBoot: number): { todaySteps: number; delta: number } {
  const today = todayKey();
  if (ledger.dayKey !== today) {
    ledger = { dayKey: today, steps: 0, lastBootCounter: totalSinceBoot };
    writeLedger(ledger);
    return { todaySteps: 0, delta: 0 };
  }
  if (ledger.lastBootCounter === undefined) {
    // First anchor of this boot/day: preserve any steps already recorded today.
    ledger = { ...ledger, lastBootCounter: totalSinceBoot };
    writeLedger(ledger);
    return { todaySteps: ledger.steps, delta: 0 };
  }
  // If the phone rebooted, totalSinceBoot resets below lastBootCounter.
  const delta =
    totalSinceBoot >= ledger.lastBootCounter
      ? Math.round(totalSinceBoot - ledger.lastBootCounter)
      : Math.round(totalSinceBoot);
  if (delta > 0) {
    ledger = {
      dayKey: today,
      steps: ledger.steps + delta,
      lastBootCounter: totalSinceBoot,
    };
    writeLedger(ledger);
  }
  return { todaySteps: ledger.steps, delta };
}

/** Returns today's persisted step total without advancing the boot baseline. */
export function getDailyMotionState(): { dayKey: string; todaySteps: number } {
  const current = readLedger();
  return { dayKey: current.dayKey, todaySteps: current.steps };
}

/** Reconciles a native `TYPE_STEP_COUNTER` reading and returns today's updated step total. */
export function recordBootSteps(totalSinceBoot: number): {
  dayKey: string;
  todaySteps: number;
  delta: number;
} {
  const res = applyBootCounter(totalSinceBoot);
  return { dayKey: todayKey(), todaySteps: res.todaySteps, delta: res.delta };
}

/**
 * Classifies the user's real-time physical activity by fusing hardware step
 * cadence, Bluetooth car audio, and recent location movement state.
 */
function classifyFusedActivity(input: {
  native: NativeMotionSnapshot;
  isLocationMoving: boolean;
}): { activity: ActivityType; confidence: 'low' | 'medium' | 'high' } {
  const { native, isLocationMoving } = input;
  // Car Bluetooth + moving with near-zero stepping = high-confidence driving.
  if (native.audioOutput === 'car_bluetooth' && native.cadencePerMin < 15) {
    return { activity: 'automotive', confidence: isLocationMoving ? 'high' : 'medium' };
  }
  if (native.cadencePerMin >= 130) {
    return { activity: 'running', confidence: 'high' };
  }
  if (native.cadencePerMin >= 18) {
    return { activity: 'walking', confidence: 'high' };
  }
  if (isLocationMoving && native.cadencePerMin < 10) {
    return { activity: 'automotive', confidence: 'medium' };
  }
  return { activity: 'stationary', confidence: native.monitoring ? 'high' : 'medium' };
}

/** Evaluates high-level state transitions (sedentary, workout ended, parking). */
function evaluateMotionTransitions(input: {
  activity: ActivityType;
  todaySteps: number;
  deltaSteps: number;
  screenInteractive: boolean;
  audioOutput: NativeMotionSnapshot['audioOutput'];
}): void {
  const store = useContextStore.getState();
  if (store.settings.hiddenMode || !store.settings.motion) return;

  const now = Date.now();
  const hour = new Date(now).getHours();
  const isDaytime = hour >= 9 && hour <= 21;

  if (input.deltaSteps >= 15 || input.activity === 'walking' || input.activity === 'running') {
    motionState.lastActiveMoveAt = now;
  }

  // 1. Parking detected: recently driving (<= 4 min ago) and now walking >= 15 steps.
  if (input.activity === 'automotive') {
    motionState.lastAutomotiveAt = now;
  } else if (
    input.activity === 'walking' &&
    motionState.lastAutomotiveAt > 0 &&
    now - motionState.lastAutomotiveAt <= 4 * 60_000 &&
    now - motionState.lastParkingEmitAt >= 15 * 60_000
  ) {
    motionState.lastParkingEmitAt = now;
    motionState.lastAutomotiveAt = 0;
    const loc = store.snapshot.location;
    recordContextEvent([
      envelope(
        'parking.detected',
        {
          lat: loc?.lat,
          lng: loc?.lng,
          note: loc?.placeName ?? loc?.address ?? undefined,
        },
        {
          motion: {
            ...store.snapshot.motion,
            currentActivity: 'walking',
            activityConfidence: 'high',
            todaySteps: input.todaySteps,
          },
        },
      ),
    ]);
  }

  // 2. Workout ended: sustained walking/running (>= 12 min and >= 1000 steps) → stationary.
  if (input.activity === 'running' || input.activity === 'walking') {
    if (
      motionState.activeSessionKind !== 'running' &&
      motionState.activeSessionKind !== 'walking'
    ) {
      motionState.activeSessionKind = input.activity;
      motionState.activeSessionStartAt = now;
      motionState.activeSessionStartSteps = input.todaySteps;
    } else if (input.activity === 'running') {
      motionState.activeSessionKind = 'running';
    }
  } else if (
    input.activity === 'stationary' &&
    (motionState.activeSessionKind === 'running' || motionState.activeSessionKind === 'walking')
  ) {
    const durationMin = Math.round((now - motionState.activeSessionStartAt) / 60_000);
    const sessionSteps = Math.max(0, input.todaySteps - motionState.activeSessionStartSteps);
    if (durationMin >= 12 && sessionSteps >= 1000) {
      const label = motionState.activeSessionKind === 'running' ? '跑步' : '快走';
      recordContextEvent([
        envelope(
          'activity.ended',
          {
            activity: label,
            durationMinutes: durationMin,
            steps: sessionSteps,
          },
          {
            motion: {
              ...store.snapshot.motion,
              currentActivity: 'stationary',
              activityConfidence: 'high',
              todaySteps: input.todaySteps,
              sedentaryMinutes: 0,
            },
          },
        ),
      ]);
    }
    motionState.activeSessionKind = null;
  }

  // 3. Daytime sedentary check: >= 90 min without stepping while screen is awake.
  const sedentaryMinutes = Math.max(0, Math.floor((now - motionState.lastActiveMoveAt) / 60_000));
  if (
    isDaytime &&
    input.screenInteractive &&
    input.activity === 'stationary' &&
    sedentaryMinutes >= 90 &&
    now - motionState.lastSedentaryAlertAt >= 120 * 60_000
  ) {
    motionState.lastSedentaryAlertAt = now;
    recordContextEvent([
      envelope(
        'health.sedentary_alert',
        { minutes: sedentaryMinutes },
        {
          motion: {
            ...store.snapshot.motion,
            currentActivity: 'stationary',
            activityConfidence: 'high',
            todaySteps: input.todaySteps,
            sedentaryMinutes,
          },
        },
      ),
    ]);
  }

  writeTransitionState(motionState);
}

function applyNativeMotionToStore(native: NativeMotionSnapshot): {
  todaySteps: number;
  activity: ActivityType;
  sedentaryMinutes: number;
} {
  const store = useContextStore.getState();
  const { todaySteps, delta } =
    typeof native.totalStepsSinceBoot === 'number'
      ? applyBootCounter(native.totalStepsSinceBoot)
      : { todaySteps: ledger.steps, delta: 0 };

  const { activity, confidence } = classifyFusedActivity({
    native,
    isLocationMoving: store.snapshot.location?.isMoving === true,
  });

  evaluateMotionTransitions({
    activity,
    todaySteps,
    deltaSteps: delta,
    screenInteractive: native.screenInteractive,
    audioOutput: native.audioOutput,
  });

  const sedentaryMinutes =
    activity === 'stationary'
      ? Math.max(0, Math.floor((Date.now() - motionState.lastActiveMoveAt) / 60_000))
      : 0;

  useContextStore.setState((prev) => ({
    snapshot: {
      ...prev.snapshot,
      motion: {
        ...prev.snapshot.motion,
        currentActivity: activity,
        activityConfidence: confidence,
        todaySteps,
        sedentaryMinutes,
      },
      device: {
        ...prev.snapshot.device,
        audioOutput: native.audioOutput,
      },
      updatedAt: new Date().toISOString(),
    },
  }));

  return { todaySteps, activity, sedentaryMinutes };
}

/**
 * Samples today's total and writes the motion + audioOutput block into the snapshot.
 */
export async function syncMotionSnapshot(): Promise<{
  ok: boolean;
  patch: Partial<LiveContextSnapshot>;
  message: string;
}> {
  if (Platform.OS === 'web') {
    return { ok: false, patch: {}, message: 'Web 预览无法读取计步器' };
  }

  // Android: read directly from hardware Sensor Hub bridge first!
  if (Platform.OS === 'android') {
    const native = await getNativeMotionSnapshot();
    if (native && native.permissionGranted) {
      if (!native.monitoring && useContextStore.getState().settings.motion) {
        await startNativeMotionMonitor();
      }
      const { todaySteps, activity, sedentaryMinutes } = applyNativeMotionToStore(native);
      const patch: Partial<LiveContextSnapshot> = {
        motion: {
          currentActivity: activity,
          activityConfidence: native.monitoring ? 'high' : 'medium',
          todaySteps,
          sedentaryMinutes,
        },
        device: {
          ...useContextStore.getState().snapshot.device,
          audioOutput: native.audioOutput,
        },
      };
      return {
        ok: true,
        patch,
        message: `今日 ${todaySteps} 步 · ${activity} · 音频=${native.audioOutput}`,
      };
    }
  }

  const available = await Pedometer.isAvailableAsync().catch(() => false);
  if (!available) {
    return { ok: false, patch: {}, message: '此设备没有计步传感器' };
  }

  let todaySteps = ledger.steps;
  if (Platform.OS === 'ios') {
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
      // Fall back to accumulated count.
    }
  }

  const state = useContextStore.getState();
  const previousSteps = state.snapshot.motion?.todaySteps ?? 0;
  const delta = Math.max(0, todaySteps - previousSteps);
  if (delta > 15) {
    motionState.lastActiveMoveAt = Date.now();
    writeTransitionState(motionState);
  }
  const sedentaryMinutes = Math.max(
    0,
    Math.floor((Date.now() - motionState.lastActiveMoveAt) / 60_000),
  );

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

/** Explicit foreground-only posture probe (1.2s burst, never runs in background). */
export async function probeCurrentPosture() {
  return sampleForegroundPosture();
}

/**
 * Starts low-power step & state sensing:
 *  - Android: hardware Sensor Hub `TYPE_STEP_COUNTER` (60s batching) +
 *    one-shot `TYPE_SIGNIFICANT_MOTION`, reactively toggled with `settings.motion`.
 *  - iOS: foreground `Pedometer.watchStepCount`.
 */
export function startStepAccumulator(): () => void {
  if (Platform.OS === 'web') return () => undefined;

  if (Platform.OS === 'android') {
    let running = false;
    const nativeSub = subscribeNativeMotionUpdates((snap) => {
      applyNativeMotionToStore(snap);
    });

    const reconcile = async () => {
      const { settings } = useContextStore.getState();
      const shouldRun = settings.motion && !settings.hiddenMode;
      if (shouldRun && !running) {
        running = await startNativeMotionMonitor();
        if (running) {
          const snap = await getNativeMotionSnapshot();
          if (snap) applyNativeMotionToStore(snap);
        }
      } else if (!shouldRun && running) {
        await stopNativeMotionMonitor();
        running = false;
      }
    };

    void reconcile();
    const unsubStore = useContextStore.subscribe((state, prev) => {
      if (
        state.settings.motion !== prev.settings.motion ||
        state.settings.hiddenMode !== prev.settings.hiddenMode
      ) {
        void reconcile();
      }
    });

    return () => {
      nativeSub.remove();
      unsubStore();
      if (running) void stopNativeMotionMonitor();
    };
  }

  let subscription: { remove: () => void } | null = null;
  void (async () => {
    const available = await Pedometer.isAvailableAsync().catch(() => false);
    if (!available) return;

    subscription = Pedometer.watchStepCount((result) => {
      const delta = Number(result.steps ?? 0);
      if (delta <= 0) return;
      const today = todayKey();
      if (ledger.dayKey !== today) {
        ledger = { dayKey: today, steps: 0 };
      }
      ledger = { ...ledger, steps: ledger.steps + delta };
      writeLedger(ledger);
      motionState.lastActiveMoveAt = Date.now();
      writeTransitionState(motionState);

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
