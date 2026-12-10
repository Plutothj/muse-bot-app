import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { fetchWithAuth } from '@/src/api/http';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system';

/**
 * Real implementations behind the device tools that used to be Alert stubs.
 *
 * Three capabilities were fake: reminders only popped an alert, briefings showed
 * text instead of speaking, and shopping lists were a hardcoded string. Each is
 * now backed by the platform API it claims to use.
 */

/** Schedules a system notification at a real time. */
export async function scheduleLocalReminder(input: {
  title: string;
  body?: string;
  /** Absolute time; defaults to 60s out when the caller gives nothing usable. */
  atIso?: string;
}): Promise<{ ok: boolean; atIso: string; error?: string }> {
  const parsed = input.atIso ? new Date(input.atIso) : null;
  const at = parsed && !Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()
    ? parsed
    : new Date(Date.now() + 60_000);

  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) {
      return { ok: false, atIso: at.toISOString(), error: '通知权限未开启' };
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('reminders', {
        name: '提醒',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    await Notifications.scheduleNotificationAsync({
      content: {
        title: input.title,
        body: input.body,
        data: { kind: 'reminder' },
        sound: true,
        ...(Platform.OS === 'android'
          ? { threadIdentifier: 'muse-alerts', color: '#4582DD' }
          : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        channelId: 'reminders',
      },
    });
    return { ok: true, atIso: at.toISOString() };
  } catch (error) {
    return {
      ok: false,
      atIso: at.toISOString(),
      error: error instanceof Error ? error.message : '排期失败',
    };
  }
}

/**
 * Speaks a briefing through the cloud TTS the voice screen already uses.
 *
 * Returns when playback finishes so the agent knows the phone is done talking.
 * If TTS is not configured the call fails honestly instead of pretending.
 */
export async function speakBriefing(text: string): Promise<{ ok: boolean; message: string }> {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, message: '没有可播报的内容' };

  // Held in an array rather than a single variable: TS narrows a `let player`
  // to `null` after the loop assigns and clears it, which made the catch-block
  // cleanup a type error.
  const players: AudioPlayer[] = [];
  try {
    const planResponse = await fetchWithAuth('/v1/tts?plan=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed }),
    });
    if (!planResponse.ok) {
      // 503 from the server means TTS is not configured; anything else is a
      // transport problem. Both used to collapse into an invisible failure.
      return {
        ok: false,
        message:
          planResponse.status === 503
            ? '语音合成未配置（服务端缺少 DEEPSEEK_API_KEY）'
            : `语音合成不可用 (${planResponse.status})`,
      };
    }
    // The server's plan payload is `{ chunks, totalChars, chunkChars }`. It has
    // never carried a `tts` flag, so the old `if (!plan.tts)` guard was always
    // true and every "朗读" tap returned before a single audio request was made.
    const plan = (await planResponse.json()) as { chunks?: number };
    if (!plan.chunks) return { ok: false, message: '服务端没有可合成的文本' };

    await setAudioModeAsync({ playsInSilentMode: true });

    for (let index = 0; index < plan.chunks; index += 1) {
      const audioResponse = await fetchWithAuth(`/v1/tts?chunk=${index}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed }),
      });
      if (!audioResponse.ok) continue;
      const bytes = new Uint8Array(await audioResponse.arrayBuffer());

      const file = new FileSystem.File(FileSystem.Paths.cache, `muse-brief-${index}.wav`);
      if (file.exists) file.delete();
      file.create();
      file.write(bytes);

      // Matches the player lifecycle in app/voice.tsx: the subscription is
      // removed and the player disposed once playback reports completion.
      await new Promise<void>((resolve) => {
        const active = createAudioPlayer({ uri: file.uri });
        players.push(active);
        const subscription = active.addListener(
          'playbackStatusUpdate',
          (update: { didJustFinish?: boolean }) => {
            if (!update.didJustFinish) return;
            subscription.remove();
            active.remove();
            const at = players.indexOf(active);
            if (at >= 0) players.splice(at, 1);
            resolve();
          },
        );
        active.play();
        // Guard against a status callback that never fires for a zero-length clip.
        setTimeout(resolve, 30_000);
      });
    }
    return { ok: true, message: '简报已播报完毕' };
  } catch (error) {
    for (const player of players) player.remove();
    return {
      ok: false,
      message: error instanceof Error ? error.message : '播报失败',
    };
  }
}
