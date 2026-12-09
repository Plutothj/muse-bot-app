import {
  RecordingPresets,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import { router } from 'expo-router';
import { MotiView } from 'moti';
import { Mic, MicOff, PhoneOff, Square } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { fetchWithAuth } from '@/src/api/http';
import { transcribeAudio } from '@/src/api/upload';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { useMuseChat } from '@/src/services/useMuseChat';

/**
 * Voice mode.
 *
 * Real loop: hold the mic → record → POST /v1/asr for the transcript → send it
 * through the normal chat stream → POST /v1/tts for the reply audio → play it.
 *
 * Previously this screen only animated an orb and toggled a label, so it looked
 * like a voice assistant while doing nothing. Voice and text now share one
 * conversation, which is why the transcript goes through `useMuseChat` instead
 * of a separate voice endpoint.
 */

const modes = ['全屏形象', '伴随模式', '仅语音'] as const;

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

const PHASE_CAPTIONS: Record<Phase, { title: string; sub: string }> = {
  idle: { title: '轻点说话', sub: '我会把你的话转成文字再回答' },
  listening: { title: '正在聆听…', sub: '再次轻点结束' },
  thinking: { title: '正在思考…', sub: '马上就好' },
  speaking: { title: '正在说话…', sub: '随时可以点麦克风打断' },
  error: { title: '出了点问题', sub: '轻点重试或改用手动输入' },
};

export default function VoiceScreen() {
  const [mode, setMode] = useState<(typeof modes)[number]>('全屏形象');
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean | null>(null);

  const pulse = useSharedValue(0.9);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const { sendMessage, messages, status } = useMuseChat('main', 'voice');

  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;

  // Capability probe: hide the mic when the server has no DeepSeek key rather
  // than recording a clip that can only fail.
  useEffect(() => {
    let cancelled = false;
    void fetchWithAuth('/v1/capabilities')
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { asr?: boolean; tts?: boolean };
        if (!cancelled) setVoiceEnabled(Boolean(data.asr && data.tts));
      })
      .catch(() => {
        if (!cancelled) setVoiceEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(phase === 'listening' ? 1.14 : 1.05, {
        duration: phase === 'listening' ? 900 : 1800,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true,
    );
  }, [phase, pulse]);

  // Speaking the assistant's latest turn, once it finishes streaming.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || phaseRef.current !== 'thinking') return;
    if (status === 'streaming' || status === 'submitted') return;

    const text = (last.parts ?? [])
      .filter((part) => part.type === 'text' && 'text' in part)
      .map((part) => (part as { text: string }).text)
      .join('')
      .trim();
    if (!text) {
      setPhase('idle');
      return;
    }

    setReply(text);
    void speak(text);
  }, [messages, status]);

  const speak = useCallback(async (text: string) => {
    try {
      setPhase('speaking');
      // Chunk plan first so long replies play in order without one huge request.
      const planResponse = await fetchWithAuth('/v1/tts?plan=1', {
        method: 'POST',
        body: JSON.stringify({ text }),
        headers: { 'Content-Type': 'application/json' },
      });
      if (!planResponse.ok) throw new Error('TTS 不可用');
      const plan = (await planResponse.json()) as { chunks: number };

      for (let index = 0; index < plan.chunks; index += 1) {
        const audioResponse = await fetchWithAuth(`/v1/tts?chunk=${index}`, {
          method: 'POST',
          body: JSON.stringify({ text }),
          headers: { 'Content-Type': 'application/json' },
        });
        if (!audioResponse.ok) throw new Error('TTS 合成失败');

        const bytes = new Uint8Array(await audioResponse.arrayBuffer());
        const target = new FileSystem.File(FileSystem.Paths.cache, `muse-tts-${index}.wav`);
        target.write(bytes);

        await new Promise<void>((resolve) => {
          const player = createAudioPlayer({ uri: target.uri });
          playerRef.current = player;
          const subscription = player.addListener('playbackStatusUpdate', (update: { didJustFinish?: boolean }) => {
            if (!update.didJustFinish) return;
            subscription.remove();
            player.remove();
            resolve();
          });
          player.play();
        });
      }
      setPhase('idle');
    } catch (error) {
      console.warn('[voice] speak failed', error);
      setPhase('idle');
    }
  }, []);

  const listen = useCallback(async () => {
    if (phaseRef.current === 'listening') {
      // Stop → transcribe.
      try {
        setPhase('thinking');
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error('没有录到音频');

        // `RecordingPresets.HIGH_QUALITY` records AAC in an `.m4a` container.
        // Building a FormData with `{ uri, name, type }` here used to fail inside
        // expo/fetch's converter ("Unsupported FormDataPart implementation"),
        // and the old `clip.wav` / `audio/wav` labels described a format the
        // recorder never produced.
        const { text: recognized } = await transcribeAudio({
          uri,
          name: 'clip.m4a',
          mimeType: 'audio/m4a',
        });
        const said = recognized.trim();
        if (!said) {
          setPhase('idle');
          return;
        }

        setTranscript(said);
        await sendMessage({ text: said });
      } catch (error) {
        setPhase('error');
        Alert.alert('语音识别失败', error instanceof Error ? error.message : '请重试');
      }
      return;
    }

    // Start a new turn: stop any playback so the mic does not pick it up.
    try {
      playerRef.current?.pause?.();
      setReply('');
      setTranscript('');
      setPhase('listening');
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setPhase('idle');
        Alert.alert('需要麦克风权限', '请在系统设置里允许 Muse 使用麦克风。');
        return;
      }
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (error) {
      setPhase('error');
      Alert.alert('无法开始录音', error instanceof Error ? error.message : '请重试');
    }
  }, [recorder, sendMessage]);

  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));
  const caption = PHASE_CAPTIONS[phase];

  /**
   * Voice phases are real agent states, so they should not be a coloured disc:
   * 35 listens, 30 thinks with the 3D halo, 39 speaks with the streaming face,
   * 34 flags a failure. This is also the largest orb stage in the app.
   */
  const voiceEmotion =
    phase === 'listening'
      ? '35'
      : phase === 'thinking'
        ? '30'
        : phase === 'speaking'
          ? '39'
          : phase === 'error'
            ? '34'
            : '02';
  const phaseGlow =
    phase === 'listening'
      ? '#0A6BFF'
      : phase === 'thinking'
        ? '#6B7280'
        : phase === 'speaking'
          ? '#10B981'
          : phase === 'error'
            ? '#EF4444'
            : '#0A6BFF';

  /**
   * The three modes are genuinely different layouts, not three labels.
   *
   *  - 全屏形象: big orb, orb occupies the centre
   *  - 伴随模式: small orb pinned to the top third, transcript scrolls below it
   *  - 仅语音: no orb at all, just a waveform bar and the captions
   */
  const orbSize = mode === '全屏形象' ? 220 : mode === '伴随模式' ? 112 : 0;
  const showOrb = mode !== '仅语音';
  const showTranscript = mode !== '仅语音';

  return (
    <View style={styles.container}>
      <View style={styles.modeRow}>
        {modes.map((item) => (
          <Pressable
            key={item}
            onPress={() => setMode(item)}
            style={[styles.modePill, mode === item && styles.modePillActive]}>
            <Text style={[styles.modeText, mode === item && styles.modeTextActive]}>{item}</Text>
          </Pressable>
        ))}
      </View>

      <View style={[styles.orbWrap, mode === '伴随模式' && styles.orbWrapAlongside]}>
        {showOrb ? (
          <View style={styles.orbStack}>
            {orbSize >= 200 ? (
              <>
                <View style={[styles.orbLayer, { width: 268, height: 268, opacity: 0.08, backgroundColor: phaseGlow }]} />
                <View style={[styles.orbLayer, { width: 238, height: 238, opacity: 0.14, backgroundColor: phaseGlow }]} />
              </>
            ) : null}
            <Animated.View
              style={[styles.orb, { width: orbSize, height: orbSize }, orbStyle]}>
              <MuseBall
                emotion={voiceEmotion}
                size={orbSize}
                interactive={false}
              />
            </Animated.View>
          </View>
        ) : (
          // 仅语音: a live level bar instead of a face, since the screen may be off
          <View style={styles.audioBars}>
            {[0, 1, 2, 3, 4, 5, 6].map((index) => (
              <MotiView
                key={index}
                from={{ scaleY: 0.3 }}
                animate={{ scaleY: phase === 'listening' ? 0.9 : phase === 'speaking' ? 0.7 : 0.25 }}
                transition={{
                  loop: phase === 'listening' || phase === 'speaking',
                  type: 'timing',
                  duration: 420 + index * 60,
                } as never}
                style={styles.audioBar}
              />
            ))}
          </View>
        )}

        <Text style={styles.caption}>{caption.title}</Text>
        <Text style={styles.subCaption}>{caption.sub}</Text>

        {showTranscript && transcript ? <Text style={styles.transcript}>「{transcript}」</Text> : null}
        {showTranscript && reply ? (
          <Text style={styles.reply} numberOfLines={mode === '伴随模式' ? 6 : 3}>
            {reply}
          </Text>
        ) : null}

        {phase === 'listening' ? (
          <Text style={styles.timer}>{Math.floor(recorderState.durationMillis / 1000)}s</Text>
        ) : null}

        {voiceEnabled === false ? (
          <Text style={styles.warning}>
            服务端未配置语音能力（需要 DEEPSEEK_API_KEY），可用文字对话。
          </Text>
        ) : null}
      </View>

      <View style={styles.controls}>
        <Pressable
          disabled={voiceEnabled === false}
          style={[styles.controlButton, phase === 'listening' && styles.controlButtonActive]}
          onPress={listen}>
          {phase === 'listening' ? (
            <Square size={20} color="#FFFFFF" fill="#FFFFFF" />
          ) : phase === 'speaking' ? (
            <MicOff size={22} color="#FFFFFF" />
          ) : (
            <Mic size={22} color="#FFFFFF" />
          )}
        </Pressable>
        <Pressable style={[styles.controlButton, styles.hangup]} onPress={() => router.back()}>
          <PhoneOff size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0C0F', paddingTop: 64, paddingBottom: 48, alignItems: 'center' },
  modeRow: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 9999, padding: 4, gap: 2 },
  modePill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9999 },
  modePillActive: { backgroundColor: 'rgba(255,255,255,0.16)' },
  modeText: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontWeight: '600' },
  modeTextActive: { color: '#FFFFFF' },
  orbWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  // Alongside mode pins the orb high so the transcript gets the space below.
  orbWrapAlongside: { justifyContent: 'flex-start', paddingTop: 8 },
  audioBars: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 96,
  },
  audioBar: {
    width: 6,
    height: 56,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.55)',
  },
  orbStack: { alignItems: 'center', justifyContent: 'center' },
  orbLayer: { position: 'absolute', borderRadius: 9999 },
  // No overflow clipping here: the orb's ribbons and confetti deliberately
  // bleed past the sphere's bounding box.
  orb: { alignItems: 'center', justifyContent: 'center' },
  caption: { color: '#FFFFFF', fontSize: 18, fontWeight: '600', marginTop: 10 },
  subCaption: { color: 'rgba(255,255,255,0.55)', fontSize: 13 },
  transcript: { color: 'rgba(255,255,255,0.8)', fontSize: 14, textAlign: 'center', marginTop: 14 },
  reply: { color: 'rgba(255,255,255,0.6)', fontSize: 13, textAlign: 'center', marginTop: 6 },
  timer: { color: 'rgba(255,255,255,0.45)', fontSize: 12, marginTop: 4 },
  warning: { color: '#FBBF24', fontSize: 12, textAlign: 'center', marginTop: 16 },
  controls: { flexDirection: 'row', gap: 18 },
  controlButton: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  controlButtonActive: { backgroundColor: '#0A6BFF' },
  hangup: { backgroundColor: '#EF4444' },
});
