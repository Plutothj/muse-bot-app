import { normalizePermissionKey } from '@/src/services/permissions/catalog';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { PermissionCardPayload } from '@/src/types/muse';

/**
 * Read-only tools are safe to replay after a grant. Writes (SMS, call, calendar
 * update/delete) are never replayed automatically: the original turn never got
 * its approval, so replaying one would be an unapproved side effect.
 */
const REPLAYABLE_TOOLS = new Set([
  'device.get_device_status',
  'device.get_current_city',
  'device.get_precise_location',
  'device.location_diagnostics',
  'device.read_health_summary',
  'device.get_usage_summary',
  'device.search_contact',
  'device.calendar_list_events',
  'device.read_call_log',
  'device.list_installed_apps',
  'device.read_recent_screenshot',
]);

const DEDUPE_WINDOW_MS = 5 * 60_000;

/**
 * Appends a local permission card to the active thread, deduplicating against
 * any recent pending card for the same permission so model retries never spam
 * identical cards into the transcript.
 */
export function promptPermission(input: {
  permission: PermissionCardPayload['permission'];
  title: string;
  reason: string;
  retry?: { tool: string; args: Record<string, unknown>; requiresUserConfirm?: boolean };
  threadId?: string;
}): string {
  const normalized = normalizePermissionKey(input.permission);
  const store = useMuseStore.getState();
  const threadId = input.threadId ?? store.activeThreadId ?? 'main';

  const now = Date.now();
  const existing = [...store.messages]
    .reverse()
    .find(
      (message) =>
        message.threadId === threadId &&
        message.kind === 'permission_card' &&
        message.permission &&
        message.permission.status === 'pending' &&
        normalizePermissionKey(message.permission.permission) === normalized &&
        now - new Date(message.createdAt).getTime() < DEDUPE_WINDOW_MS,
    );
  if (existing) return existing.id;

  const id = `perm-${normalized}-${now}`;
  const createdAt = new Date().toISOString();
  const retry =
    input.retry && REPLAYABLE_TOOLS.has(input.retry.tool) ? input.retry : undefined;

  store.addMessage({
    id,
    threadId,
    role: 'agent',
    kind: 'permission_card',
    content: input.title,
    createdAt,
    deliveryState: 'sent',
    permission: {
      permission: normalized,
      title: input.title,
      reason: input.reason,
      status: 'pending',
      retry,
      createdAt,
    },
  });
  return id;
}
