export type DeviceToolName =
  // Live device read: battery, charging, model, OS. The cloud only sees the
  // last snapshot it was pushed, so "how much battery do I have" and "what
  // phone is this" have to hit the hardware directly.
  | 'device.get_device_status'
  // Reverse-geocoded city/district read right now. The snapshot's city goes
  // stale (and starts as a placeholder), so a location question must not be
  // answered from it.
  | 'device.get_current_city'
  | 'device.get_precise_location'
  | 'device.location_diagnostics'
  | 'device.read_health_summary'
  | 'device.schedule_local_reminder'
  | 'device.open_deep_link'
  | 'device.speak_briefing'
  | 'device.update_live_activity'
  | 'device.save_parking_pin'
  | 'device.create_shopping_checklist'
  | 'device.toggle_checklist_item'
  // L1: calendar / alarm / contacts
  | 'device.calendar_list_events'
  | 'device.calendar_upsert_event'
  | 'device.calendar_delete_event'
  | 'device.set_alarm_or_timer'
  | 'device.get_alarms'
  | 'device.search_contact'
  // Outbound comms. These reach another person, so both are approval-gated and
  // their numbers are screened in Kotlin (emergency / premium codes refused).
  | 'device.send_sms'
  | 'device.place_call'
  // L2: notification reply / usage stats
  | 'device.reply_notification'
  | 'device.get_usage_summary'
  // Local data reads: call log, launcher apps, screenshot OCR, clipboard.
  | 'device.read_call_log'
  | 'device.list_installed_apps'
  | 'device.read_recent_screenshot'
  | 'device.read_clipboard'
  // L3: accessibility automation
  | 'device.read_ui_tree'
  | 'device.android_phone_use'
  | 'device.android_permission_status';

export type DeviceToolCallRequest = {
  callId: string;
  tool: DeviceToolName;
  args: Record<string, unknown>;
  /** Sensitive tools must be approved in chat before the native layer runs them. */
  requiresUserConfirm: boolean;
  /**
   * The cloud already holds an approval for this exact call, so the phone runs
   * it directly instead of surfacing a second approval card.
   */
  preApproved?: boolean;
  expiresAt: string;
};

/** Tools that are hard-blocked at the native layer without an approval. */
export const APPROVAL_REQUIRED_TOOLS: DeviceToolName[] = [
  'device.reply_notification',
  'device.calendar_delete_event',
  // Anything that speaks to a third party or places a call must be confirmed.
  'device.send_sms',
  'device.place_call',
];

export type PhoneUseAction =
  | { action: 'open_app'; packageName: string }
  | { action: 'click_node'; nodeId: number }
  | { action: 'tap'; x: number; y: number }
  | { action: 'type_text'; nodeId: number; text: string; clearFirst?: boolean }
  | { action: 'swipe'; startX: number; startY: number; endX: number; endY: number; durationMs?: number }
  | { action: 'global'; key: 'BACK' | 'HOME' | 'RECENTS' }
  | { action: 'wait'; durationMs: number }
  | { action: 'request_human_takeover'; reason: string }
  | { action: 'done'; summary: string };

export type UiNode = {
  id: number;
  type: string;
  text?: string;
  bounds: [number, number, number, number];
  clickable?: boolean;
  editable?: boolean;
  scrollable?: boolean;
  checkable?: boolean;
};

export type CompressedUiTree = {
  packageName: string;
  screenHash: string;
  nodes: UiNode[];
};
