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

/**
 * Appends a local permission card to the main thread.
 *
 * The server never sends this kind: it exists only when a device tool failed on
 * a missing grant, and it carries the exact failed call so the card can replay
 * it once the permission is on.
 */
export function promptPermission(input: {
  permission: PermissionCardPayload['permission'];
  title: string;
  reason: string;
  retry?: { tool: string; args: Record<string, unknown>; requiresUserConfirm?: boolean };
}): string {
  const id = `perm-${input.permission}-${Date.now()}`;
  const createdAt = new Date().toISOString();
  const retry =
    input.retry && REPLAYABLE_TOOLS.has(input.retry.tool) ? input.retry : undefined;
  useMuseStore.getState().addMessage({
    id,
    threadId: 'main',
    role: 'agent',
    kind: 'permission_card',
    content: input.title,
    createdAt,
    deliveryState: 'sent',
    permission: {
      permission: input.permission,
      title: input.title,
      reason: input.reason,
      status: 'pending',
      retry,
      createdAt,
    },
  });
  return id;
}
