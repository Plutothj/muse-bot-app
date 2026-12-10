import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

/**
 * Notification channel matrix.
 *
 * Five channels, because Android lets the user mute each one independently:
 * approvals must be loud, task progress must be silent after the first alert,
 * and the background daemon must never make a sound. One shared channel would
 * force the loudest setting onto everything.
 *
 * Sound selection follows the spec's "mode suffix" rule: Android locks a
 * channel's sound the first time it is created, so switching between the
 * built-in chime and the system tone has to happen by creating a *new* channel
 * id and deleting the old one.
 */
export const CHANNELS = {
  approval: 'muse_approval',
  liveTask: 'muse_live_task',
  chat: 'muse_chat',
  // v2: Android freezes a channel's importance at creation, so the old
  // `muse_proactive` (DEFAULT) could never become a heads-up channel in place.
  proactive: 'muse_proactive_v2',
  daemon: 'muse_daemon',
} as const;

export type ChannelKey = keyof typeof CHANNELS;
export type SoundMode = 'system' | 'custom' | 'silent';

/** What each channel is for, so the settings screen can label them. */
export const CHANNEL_META: Record<
  ChannelKey,
  { name: string; description: string; importance: Notifications.AndroidImportance }
> = {
  approval: {
    name: '需你批准的操作',
    description: '发送消息、付款、修改日程前的确认请求',
    importance: Notifications.AndroidImportance.HIGH,
  },
  liveTask: {
    name: '实时任务进度',
    description: '后台任务进行中的进度更新（首次提醒后静默）',
    importance: Notifications.AndroidImportance.DEFAULT,
  },
  chat: {
    name: 'Muse 消息与回复',
    description: '对话回复与追问',
    importance: Notifications.AndroidImportance.HIGH,
  },
  proactive: {
    name: '主动提醒与简报',
    description: '上下文提醒、早晚简报、可撤销操作回执',
    // HIGH is what produces a heads-up banner + vibration; DEFAULT only lands
    // silently in the status bar on One UI.
    importance: Notifications.AndroidImportance.HIGH,
  },
  daemon: {
    name: '后台待命',
    description: '保持与云端连接的常驻服务，不会响铃',
    importance: Notifications.AndroidImportance.MIN,
  },
};

/** Resolves the concrete channel id for a key, honouring the sound mode. */
export function channelIdFor(key: ChannelKey, mode: SoundMode = 'system'): string {
  const base = CHANNELS[key];
  // The suffix is what makes a sound change take effect at all on Android 8+.
  return mode === 'system'
    ? `${base}_system`
    : mode === 'custom'
      ? `${base}_custom`
      : `${base}_silent`;
}

/**
 * Creates (or migrates) every channel.
 *
 * Old ids are deleted when the mode changed, because `createNotificationChannel`
 * is a no-op for an existing id.
 */
export async function ensureNotificationChannels(
  input: { soundMode?: Partial<Record<ChannelKey, SoundMode>> } = {},
): Promise<void> {
  if (Platform.OS !== 'android') return;

  for (const key of Object.keys(CHANNELS) as ChannelKey[]) {
    const meta = CHANNEL_META[key];
    const mode = input.soundMode?.[key] ?? (key === 'daemon' ? 'silent' : 'system');
    const id = channelIdFor(key, mode);
    const loud = meta.importance === Notifications.AndroidImportance.HIGH;

    // Delete the sibling ids so a previously created channel cannot keep the old
    // sound. Deleting an id that does not exist is a no-op.
    for (const other of ['system', 'custom', 'silent'] as SoundMode[]) {
      if (other === mode) continue;
      await Notifications.deleteNotificationChannelAsync(
        channelIdFor(key, other),
      ).catch(() => undefined);
    }

    // The pre-v2 proactive ids are frozen at DEFAULT importance. Drop them so
    // Android's channel settings do not show a dead duplicate.
    if (key === 'proactive') {
      for (const legacy of ['system', 'custom', 'silent'] as SoundMode[]) {
        await Notifications.deleteNotificationChannelAsync(
          `muse_proactive_${legacy}`,
        ).catch(() => undefined);
      }
    }

    await Notifications.setNotificationChannelAsync(id, {
      name: meta.name,
      description: meta.description,
      importance: meta.importance,
      enableVibrate: loud,
      vibrationPattern: loud ? [0, 120, 90, 120] : undefined,
      lockscreenVisibility:
        meta.importance === Notifications.AndroidImportance.MIN
          ? Notifications.AndroidNotificationVisibility.SECRET
          : Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  }
}

/**
 * Opens the system channel settings for one channel.
 *
 * Users who want a ringtone the app does not ship have to pick it here; the
 * spec calls this out as the escape hatch.
 */
export async function openChannelSettings(
  key: ChannelKey,
  mode: SoundMode = 'system',
): Promise<void> {
  if (Platform.OS !== 'android') return;
  const IntentLauncher = await import('expo-intent-launcher');
  const appId = (globalThis as { __museAppId?: string }).__museAppId;
  try {
    await IntentLauncher.startActivityAsync('android.settings.CHANNEL_NOTIFICATION_SETTINGS', {
      extra: {
        'android.provider.extra.APP_PACKAGE': appId ?? 'com.anonymous.museapp',
        'android.provider.extra.CHANNEL_ID': channelIdFor(key, mode),
      },
    });
  } catch {
    await IntentLauncher.startActivityAsync('android.settings.APP_NOTIFICATION_SETTINGS').catch(
      () => undefined,
    );
  }
}
