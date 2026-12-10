import {
  RecordingPresets,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Activity, ChevronLeft, Mic, MicOff, Square, X } from 'lucide-react-native';
import { MotiView } from 'moti';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton, Segmented, useSpecPalette } from '@/src/components/ui/spec';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { alertDialog } from '@/src/components/sheets/ConfirmSheet';
import { fetchWithAuth } from '@/src/api/http';
import { transcribeAudio } from '@/src/api/upload';
import { useMuseChat } from '@/src/services/useMuseChat';
import { showToast } from '@/src/services/toast';
import { Typography } from '@/src/theme/tokens';

/**
 * 实时语音对话 — the prototype's light immersive stage:
 * status label, 152 orb, waveform, one quote, three-state indicator, mic/close.
 *
 * Voice and text share one conversation: the transcript goes through the normal
 * chat stream, then the reply is spoken, so nothing said here is a dead end.
 */

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

const PHASE_LABEL: Record<Phase, string> = {
  idle: '轻点说话',
  listening: '正在倾听',
  thinking: '正在思考',
  speaking: 'Muse 正在回复',
  error: '出了点问题',
};

const PHASE_ITEMS = [
  { key: 'listening' as const, label: '倾听' },
  { key: 'thinking' as const, label: '思考' },
  { key: 'speaking' as const, label: '回复' },
];

const BAR_HEIGHTS: Record<Phase, number[]> = {
  idle: [10, 18, 12, 16, 10, 14, 8],
  listening: [10, 26, 34, 18, 30, 14, 22],
  thinking: [12, 16, 20, 16, 12, 16, 12],
  speaking: [18, 32, 24, 36, 28, 30, 16],
  error: [8, 10, 8, 10, 8, 10, 8],
};

export default function VoiceScreen() {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const sheets = useSheetBus();
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean | null>(null);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const { sendMessage, messages, status } = useMuseChat('main', 'voice');

  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;

  // Capability probe: hide the mic when the server has no ASR/TTS rather than
  // recording a clip that can only fail.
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

  // Speak the assistant's latest turn once it finishes streaming.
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
          const subscription = player.addListener(
            'playbackStatusUpdate',
            (update: { didJustFinish?: boolean }) => {
              if (!update.didJustFinish) return;
              subscription.remove();
              player.remove();
              resolve();
            },
          );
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
      try {
        setPhase('thinking');
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error('没有录到音频');

        // HIGH_QUALITY records AAC in an .m4a container; sending it as wav was
        // describing a format the recorder never produced.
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
        void alertDialog({
          title: '语音识别失败',
          message: error instanceof Error ? error.message : '请重试',
        });
      }
      return;
    }

    try {
      playerRef.current?.pause?.();
      setReply('');
      setTranscript('');
      setPhase('listening');
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setPhase('idle');
        sheets.openPermissionPrimer('microphone', {
          reasonOverride: '语音对话需要使用麦克风收音，请开启权限后再次轻点麦克风说话。',
        });
        return;
      }
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (error) {
      setPhase('error');
      void alertDialog({
        title: '无法开始录音',
        message: error instanceof Error ? error.message : '请重试',
      });
    }
  }, [recorder, sendMessage, sheets]);

  const voiceEmotion =
    phase === 'listening' ? '35' : phase === 'thinking' ? '30' : phase === 'speaking' ? '39' : phase === 'error' ? '34' : '02';

  const activePhase =
    phase === 'thinking' || phase === 'speaking' || phase === 'listening' ? phase : null;

  const quote =
    phase === 'speaking'
      ? reply || '正在回复…'
      : phase === 'thinking'
        ? '正在查询并整理…'
        : phase === 'error'
          ? '语音出了点问题，轻点麦克风重试'
          : transcript
            ? `「${transcript}」`
            : '轻点麦克风开始说话';

  return (
    <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
      <LinearGradient
        colors={[palette.accentSoft, palette.bgCanvas]}
        locations={[0, 0.48]}
        style={StyleSheet.absoluteFill}
      />

      <View style={{ flex: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20 }}>
        {/* Status bar */}
        <View style={styles.topRow}>
          <IconButton onPress={() => router.back()} accessibilityLabel="返回">
            <ChevronLeft size={20} color={palette.textPrimary} />
          </IconButton>
          <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textSecondary }}>
            {PHASE_LABEL[phase]}
          </Text>
          <IconButton onPress={sheets.openActivity} accessibilityLabel="活动状态">
            <Activity size={19} color={palette.textPrimary} />
          </IconButton>
        </View>

        {/* Orb stage */}
        <View style={styles.stage}>
          <MuseBall emotion={voiceEmotion} size={152} interactive={false} />

          <View style={styles.bars} aria-hidden>
            {BAR_HEIGHTS[phase].map((height, index) => (
              <MotiView
                key={index}
                from={{ scaleY: 0.55 }}
                animate={{
                  scaleY:
                    phase === 'listening' || phase === 'speaking'
                      ? [0.6, 1.1, 0.7]
                      : phase === 'thinking'
                        ? [0.8, 1, 0.8]
                        : 0.6,
                }}
                transition={{
                  loop: phase === 'listening' || phase === 'speaking' || phase === 'thinking',
                  type: 'timing',
                  duration: 520 + index * 55,
                } as never}
                style={{
                  width: 4,
                  height,
                  borderRadius: 2,
                  backgroundColor: palette.accentPrimary,
                }}
              />
            ))}
          </View>

          <Text
            style={[Typography.sectionTitle, styles.quote, { color: palette.textPrimary }]}
            numberOfLines={4}>
            {quote}
          </Text>

          {phase === 'listening' ? (
            <Text style={[Typography.caption, { color: palette.textTertiary }]}>
              {Math.floor(recorderState.durationMillis / 1000)}s · 再次轻点结束
            </Text>
          ) : null}

          {voiceEnabled === false ? (
            <Text style={[Typography.caption, { color: palette.statusWarning, textAlign: 'center' }]}>
              服务端未配置语音能力（需要 DEEPSEEK_API_KEY），可用文字对话。
            </Text>
          ) : null}
        </View>

        {/* Controls */}
        <View style={{ paddingHorizontal: 18, gap: 18 }}>
          <Segmented
            items={PHASE_ITEMS}
            value={activePhase}
            onChange={() => showToast('语音状态会随对话自动切换')}
          />

          <View style={styles.controls}>
            <Pressable
              disabled={voiceEnabled === false}
              accessibilityLabel={phase === 'listening' ? '结束录音' : '开始说话'}
              onPress={listen}
              style={[
                styles.circle,
                {
                  backgroundColor: phase === 'listening' ? palette.accentPrimary : palette.bgSubtle,
                  opacity: voiceEnabled === false ? 0.4 : 1,
                },
              ]}>
              {phase === 'listening' ? (
                <Square size={20} color="#FFFFFF" fill="#FFFFFF" />
              ) : phase === 'speaking' ? (
                <MicOff size={22} color={palette.textPrimary} />
              ) : (
                <Mic size={22} color={palette.textPrimary} />
              )}
            </Pressable>

            <Pressable
              accessibilityLabel="结束语音"
              onPress={() => router.back()}
              style={[styles.circle, { backgroundColor: palette.statusDanger }]}>
              <X size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    paddingHorizontal: 24,
  },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 40 },
  quote: {
    textAlign: 'center',
    maxWidth: 300,
  },
  controls: { flexDirection: 'row', justifyContent: 'center', gap: 24, paddingTop: 2 },
  circle: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
