import type { DeviceToolCallRequest } from '@/src/types/deviceTools';

/**
 * Registry of device tool calls awaiting a HITL decision.
 *
 * A call is stored under its approval id when it arrives from the cloud, then
 * handed back once the user approves. Keeping it in a module-level map (rather
 * than the persisted Zustand store) is deliberate: a stale call must not be
 * replayed after a cold start — its `expiresAt` would be meaningless.
 */

type PendingCall = {
  call: DeviceToolCallRequest;
  createdAt: number;
};

const pending = new Map<string, PendingCall>();

/** Calls older than this are dropped: the user took too long to decide. */
const MAX_AGE_MS = 10 * 60 * 1000;

export function rememberPendingCall(call: DeviceToolCallRequest): string {
  const approvalId = `approval-${call.callId}`;
  pending.set(approvalId, { call, createdAt: Date.now() });
  sweep();
  return approvalId;
}

export function takePendingCall(approvalId: string): DeviceToolCallRequest | null {
  const entry = pending.get(approvalId);
  if (!entry) return null;
  pending.delete(approvalId);
  if (Date.now() - entry.createdAt > MAX_AGE_MS) return null;
  if (new Date(entry.call.expiresAt).getTime() < Date.now()) return null;
  return entry.call;
}

export function dropPendingCall(approvalId: string): void {
  pending.delete(approvalId);
}

export function pendingCallCount(): number {
  return pending.size;
}

function sweep(): void {
  const cutoff = Date.now() - MAX_AGE_MS;
  pending.forEach((entry, key) => {
    if (entry.createdAt < cutoff) pending.delete(key);
  });
}
