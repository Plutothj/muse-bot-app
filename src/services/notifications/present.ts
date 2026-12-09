import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { ApprovalPayload } from '@/src/types/muse';
import { CHANNELS, channelIdFor, type SoundMode } from './channels';

/**
 * Notification payloads for the seven types the spec defines.
 *
 * Every notification in the app goes through this module so the channel, the
 * action buttons and the in-place update semantics stay consistent. Callers pass
 * a *type*, never a raw channel id.
 */
export type MuseNotificationType =
  | 'approval_request'
  | 'live_task_progress'
  | 'chat_reply'
  | 'proactive_notice'
  | 'briefing'
  | 'undo_receipt'
  | 'daemon';

type BaseInput = {
  title: string;
  body: string;
  soundMode?: SoundMode;
  /** Lets a follow-up call replace this notification instead of stacking. */
  identifier?: string;
};

/** Approval notifications carry the id the action buttons resolve. */
export type ApprovalNotificationInput = BaseInput & {
  type: 'approval_request';
  approval: Pick<ApprovalPayload, 'approvalId' | 'serviceName' | 'riskLevel'> & {
    detailLines?: string[];
  };
};

export type ProgressNotificationInput = BaseInput & {
  type: 'live_task_progress';
  /** 0-100; omitted for indeterminate work. */
  progress?: number;
  milestone?: string;
  /** True once the task finished, which flips the notification to a check. */
  done?: boolean;
};

export type PlainNotificationInput = BaseInput & {
  type: Exclude<MuseNotificationType, 'approval_request' | 'live_task_progress'>;
};

export type MuseNotificationInput =
  | ApprovalNotificationInput
  | ProgressNotificationInput
  | PlainNotificationInput;

const TYPE_CHANNEL: Record<MuseNotificationType, keyof typeof CHANNELS> = {
  approval_request: 'approval',
  live_task_progress: 'liveTask',
  chat_reply: 'chat',
  proactive_notice: 'proactive',
  briefing: 'proactive',
  undo_receipt: 'proactive',
  daemon: 'daemon',
};

/**
 * Grouping key.
 *
 * Live progress and undo receipts collapse into one slot: a second progress
 * update should replace the first, not appear beneath it. Approvals stay
 * separate because two pending approvals are two decisions.
 */
function identifierFor(input: MuseNotificationInput): string {
  if (input.identifier) return input.identifier;
  switch (input.type) {
    case 'approval_request':
      return `approval-${input.approval.approvalId}`;
    case 'live_task_progress':
      return 'muse-live-task';
    case 'undo_receipt':
      return 'muse-undo';
    default:
      return `muse-${input.type}-${Date.now()}`;
  }
}

export async function presentMuseNotification(input: MuseNotificationInput): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;

    const channelKey = TYPE_CHANNEL[input.type];
    const soundMode = input.soundMode ?? (channelKey === 'daemon' ? 'silent' : 'system');

    const content: Notifications.NotificationContentInput = {
      title: input.title,
      body: input.body,
      data: { kind: input.type },
    };

    if (input.type === 'approval_request') {
      // BigTextStyle plus the two action buttons, which run without opening the
      // app. The category (registered in registerApprovalCategory) supplies the
      // buttons on the lock screen.
      const lines = [
        `目标应用：${input.approval.serviceName}`,
        ...(input.approval.detailLines ?? []),
        input.approval.riskLevel === 'high' ? '风险：高（不可逆）' : '',
      ].filter(Boolean);
      content.body = [input.body, ...lines].join('\n');
      content.data = {
        kind: 'approval',
        approvalId: input.approval.approvalId,
      };
      content.categoryIdentifier = 'APPROVAL_CATEGORY';
      content.sound = soundMode === 'silent' ? undefined : true;
    } else if (input.type === 'live_task_progress') {
      content.data = { kind: 'progress', done: Boolean(input.done), milestone: input.milestone };
      // The first frame alerts; later frames are silent updates in the same slot.
      content.sound = false;
      content.sticky = !input.done;
      if (input.progress !== undefined) {
        content.data.progress = input.progress;
      }
      if (input.done) content.title = `✓ ${input.title}`;
    } else if (input.type === 'daemon') {
      content.sticky = true;
      content.sound = undefined;
    } else if (soundMode !== 'silent') {
      content.sound = true;
    }

    await Notifications.scheduleNotificationAsync({
      identifier: identifierFor(input),
      content,
      trigger: null,
    });
  } catch {
    // Notifications are additive: the in-chat bubble already landed.
  }
}

/**
 * Updates an already-presented live-task notification.
 *
 * Uses the same identifier so Android replaces in place — this is what makes the
 * progress bar move instead of stacking a dozen notifications.
 */
export async function updateProgressNotification(input: {
  title: string;
  body: string;
  progress?: number;
  milestone?: string;
  done?: boolean;
}): Promise<void> {
  await presentMuseNotification({
    type: 'live_task_progress',
    identifier: 'muse-live-task',
    ...input,
  });
}

/** Dismisses the live-task notification (task cancelled or app foregrounded). */
export async function clearProgressNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.dismissNotificationAsync('muse-live-task').catch(() => undefined);
}

/** Channel id used for a type, exported for the settings screen's deep link. */
export function channelForType(type: MuseNotificationType, mode: SoundMode = 'system'): string {
  return channelIdFor(TYPE_CHANNEL[type], mode);
}
