import type { ActivityType } from '@/src/types/context';

/**
 * Activity inference from step cadence.
 *
 * Kept free of native imports so it can be reasoned about (and tested) without
 * a device. Thresholds are deliberately coarse: the consumers are proactive
 * rules like "user started running, nudge the goal", not a fitness tracker.
 */
export function inferActivity(stepsPerMinute: number, isMoving: boolean): ActivityType {
  if (!isMoving && stepsPerMinute < 1) return 'stationary';
  if (stepsPerMinute >= 130) return 'running';
  if (stepsPerMinute >= 20) return 'walking';
  if (stepsPerMinute > 0) return 'walking';
  return 'stationary';
}

/** Converting a short delta window into a per-minute rate for inference. */
export function cadenceFromDelta(deltaSteps: number, windowSeconds = 5): number {
  if (deltaSteps <= 0 || windowSeconds <= 0) return 0;
  return (deltaSteps / windowSeconds) * 60;
}
