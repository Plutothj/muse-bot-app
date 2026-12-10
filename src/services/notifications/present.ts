import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { restorePII } from '@/src/ai/local/piiRedaction';
import type { ApprovalPayload } from '@/src/types/muse';
import { CHANNELS, channelIdFor, type SoundMode } from './channels';

/**
 * Notification payloads for the seven types the spec defines.
 *
 * Every notification in the app goes through this module so the Android channel,
 * interactive action category, PII restoration, and in-place update semantics stay
 * consistent. Callers pass a *type*, never a raw channel id.
 */
export type MuseNotificationType =
  | 'approval_request'
  | 'live_task_progress'
  | 'chat_reply'
  | 'proactive_notice'
  | 'briefing'
  | 'undo_receipt'
  | 'daemon';

export const CATEGORY_APPROVAL_QUICK = 'APPROVAL_CATEGORY';
export const CATEGORY_APPROVAL_HIGH_RISK = 'APPROVAL_HIGH_RISK';
export const CATEGORY_PROACTIVE = 'PROACTIVE_CATEGORY';

/**
 * Explicit Android group key for user-facing notifications.
 *
 * When two ungrouped notifications share one package, Android's GroupHelper
 * auto-bundles them under a synthetic summary whose small icon falls back to
 * `applicationInfo.icon` (the adaptive launcher square -> solid black box).
 * Setting `threadIdentifier` makes expo-notifications post its own summary
 * copying `childNotification.smallIcon` (`@drawable/notification_icon`).
 */
const ANDROID_NOTIFICATION_GROUP = 'muse-alerts';
const ANDROID_DAEMON_GROUP = 'muse-daemon';

type BaseInput = {
  title: string;
  body: string;
  soundMode?: SoundMode;
  /** Lets a follow-up call replace this notification instead of stacking. */
  identifier?: string;
  /** Extra payload merged into `content.data` for tap routing. */
  data?: Record<string, unknown>;
};

/** Approval notifications carry the id & risk level the tray buttons depend on. */
export type ApprovalNotificationInput = BaseInput & {
  type: 'approval_request';
  approval: Pick<
    ApprovalPayload,
    'approvalId' | 'serviceName' | 'riskLevel' | 'proactiveOrigin'
  > & {
    detailLines?: string[];
    threadId?: string;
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
 * update replaces the first instead of stacking. Approvals stay separate because
 * two pending approvals are two independent decisions.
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
    case 'chat_reply': {
      const threadId =
        typeof input.data?.threadId === 'string' && input.data.threadId.trim()
          ? input.data.threadId.trim()
          : 'main';
      return `muse-chat-${threadId}`;
    }
    case 'proactive_notice': {
      const topic =
        typeof input.data?.dedupTopic === 'string' && input.data.dedupTopic.trim()
          ? input.data.dedupTopic.trim()
          : '';
      return topic ? `muse-proactive-${topic}` : `muse-proactive-${Date.now()}`;
    }
    case 'briefing':
      return 'muse-briefing-latest';
    default:
      return `muse-${input.type}-${Date.now()}`;
  }
}

export async function presentMuseNotification(input: MuseNotificationInput): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;

    const channelKey =
      input.type === 'approval_request' && input.approval.proactiveOrigin
        ? 'proactive'
        : TYPE_CHANNEL[input.type];
    const soundMode = input.soundMode ?? (channelKey === 'daemon' ? 'silent' : 'system');
    const channelId = channelIdFor(channelKey, soundMode);

    const safeTitle = restorePII(input.title);
    const safeBody = restorePII(input.body);

    const content: Notifications.NotificationContentInput = {
      title: safeTitle,
      body: safeBody,
      data: { ...(input.data ?? {}), kind: input.type },
      ...(Platform.OS === 'android'
        ? {
            threadIdentifier:
              input.type === 'daemon' ? ANDROID_DAEMON_GROUP : ANDROID_NOTIFICATION_GROUP,
            color: '#4582DD',
          }
        : {}),
    };

    if (input.type === 'approval_request') {
      const highRisk = input.approval.riskLevel === 'high';
      const serviceName = restorePII(input.approval.serviceName || 'Muse');
      const detailLines = (input.approval.detailLines ?? [])
        .map((line) => restorePII(line))
        .filter(Boolean)
        .slice(0, 4);
      const lines = [
        `涉及应用：${serviceName}`,
        ...detailLines,
        highRisk ? '高风险不可逆操作 · 建议打开核对后确认' : '',
      ].filter(Boolean);

      content.body = [safeBody, ...lines].filter(Boolean).join('\n');
      content.data = {
        ...(input.data ?? {}),
        kind: 'approval',
        approvalId: input.approval.approvalId,
        riskLevel: input.approval.riskLevel,
        threadId: input.approval.threadId ?? 'main',
      };
      // High-risk approvals never allow blind 1-tap approval from the lock screen:
      // they offer "核对并批准" (opens app) + "直接拒绝" (background).
      content.categoryIdentifier = highRisk
        ? CATEGORY_APPROVAL_HIGH_RISK
        : CATEGORY_APPROVAL_QUICK;
      content.sound = soundMode === 'silent' ? undefined : true;
    } else if (input.type === 'live_task_progress') {
      content.data = {
        ...(input.data ?? {}),
        kind: 'progress',
        done: Boolean(input.done),
        milestone: input.milestone,
      };
      content.sound = false;
      content.sticky = !input.done;
      if (input.progress !== undefined) {
        content.data.progress = input.progress;
      }
      if (input.done) content.title = `✓ ${safeTitle}`;
    } else if (input.type === 'proactive_notice') {
      content.categoryIdentifier = CATEGORY_PROACTIVE;
      content.sound = soundMode === 'silent' ? undefined : true;
    } else if (input.type === 'daemon') {
      content.sticky = true;
      content.sound = undefined;
    } else if (soundMode !== 'silent') {
      content.sound = true;
    }

    // ChannelAwareTriggerInput (`{ channelId }`) delivers immediately into the
    // exact Android notification channel configured by `channels.ts`. Passing
    // `trigger: null` previously dropped every notification into Expo's generic
    // fallback channel, breaking importance/sound/mute separation.
    const trigger: Notifications.NotificationTriggerInput =
      Platform.OS === 'android' ? { channelId } : null;

    await Notifications.scheduleNotificationAsync({
      identifier: identifierFor(input),
      content,
      trigger,
    });
  } catch (error) {
    // Notifications are additive: the in-chat bubble already landed.
    console.warn('[notify] schedule failed', error);
  }
}

/** Dismisses a specific approval notification once decided or expired. */
export async function dismissApprovalNotification(approvalId: string): Promise<void> {
  if (Platform.OS === 'web' || !approvalId) return;
  await Notifications.dismissNotificationAsync(`approval-${approvalId}`).catch(() => undefined);
}

/** Dismisses any notification by identifier safely. */
export async function dismissNotification(identifier: string): Promise<void> {
  if (Platform.OS === 'web' || !identifier) return;
  await Notifications.dismissNotificationAsync(identifier).catch(() => undefined);
}

/**
 * Updates an already-presented live-task notification in place.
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
