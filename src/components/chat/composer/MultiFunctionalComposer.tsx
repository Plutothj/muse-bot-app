import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';

import { transcribeAudio } from '@/src/api/upload';
import { APP_PACKAGE } from '@/src/constants/app';
import type { ComposerSuggestionItem } from '@/src/ai/local/composerSuggestionsEngine';
import { cleanupVoiceAndRoute } from '@/src/ai/local/localIntelligenceHub';
import { useComposerSuggestions } from '@/src/hooks/useComposerSuggestions';
import { indexCapturedIdea } from '@/src/services/context/ideaCapture';
import { setNativeTimer } from '@/src/services/device/nativeAgent';
import { showToast } from '@/src/services/toast';
import { DictationWaveform, useDictationVolume } from './DictationWaveform';
import { SuggestionStrip } from './SuggestionStrip';
import {
  AudioLines,
  ArrowUp,
  Camera,
  Check,
  CornerDownRight,
  FileText,
  Image as ImageIcon,
  Layers,
  MapPin,
  Mic,
  Plus,
  Sparkles,
  Square,
  Target,
  X,
} from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { apiFetch } from '@/src/api/http';
import { useEffect, useRef, useState } from 'react';

import { useMuseStore } from '@/src/store/useMuseStore';
import {
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { LayoutMetrics, useComposerBlurTarget, useComposerUi } from './ComposerUi';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';

export type ComposerMode = 'idle' | 'streaming' | 'typing' | 'dictating';

export type ComposerAttachment = {
  id: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
  uri: string;
  name: string;
  uploadProgress: number;
  /**
   * Local OCR sidecar for a shared image. The image and this text travel
   * together, but only one is sent: text-heavy screenshots go as text, visual
   * ones upload the original.
   */
  ocrText?: string;
  /** Which channel this shared image uses. Absent for picker/camera images. */
  ocrRoute?: 'text' | 'image';
};

export type QuoteReplyRef = {
  messageId: string;
  role: 'user' | 'agent';
  previewText: string;
  kind?: 'message' | 'briefing' | 'document';
  title?: string;
  fullContext?: string;
};

export type MentionRef = {
  id: string;
  title: string;
  kind: 'goal' | 'artifact';
  fileUrl?: string;
};

type Props = {
  threadId: string;
  value: string;
  onChangeText: (text: string) => void;
  isAgentStreaming: boolean;
  attachments: ComposerAttachment[];
  quoteReply: QuoteReplyRef | null;
  mentioned: MentionRef[];
  onClearQuote: () => void;
  onAddMention?: (item: MentionRef) => void;
  onRemoveMention: (id: string) => void;
  onAddAttachments: (items: ComposerAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  /** Lets the composer reflect upload progress as bytes leave the device. */
  onUpdateAttachment?: (id: string, patch: Partial<ComposerAttachment>) => void;
  onSend: (payload: {
    text: string;
    attachments: ComposerAttachment[];
    quoteMessageId?: string;
    mentionedIds?: string[];
  }) => void;
  onStopStreaming: () => void;
  onOpenRealtimeVoice: () => void;
  onPickImage: () => Promise<ComposerAttachment[]>;
  onPickFile: () => Promise<ComposerAttachment[]>;
  /** Camera capture; falls back to the library when omitted. */
  onCapturePhoto?: () => Promise<ComposerAttachment[]>;
  /** Current location as an attachment chip. */
  onPickLocation?: () => Promise<ComposerAttachment[]>;
  clipboardHint?: string | null;
  onAcceptClipboard?: () => void;
  /** Local OCR state for a shared image; renders the text/image switch. */
  shareOcr?: { chars: number; mode: 'text' | 'image' } | null;
  onToggleShareRoute?: () => void;
  bottomInset?: number;
};

/**
 * Built-in shortcuts that always work, merged with the user's own crystallized
 * skills fetched from `/v1/skills/active`.
 */
const builtinSkills = [
  { id: 'summary', label: '总结今日邮件', prompt: '/总结今日邮件 ' },
  { id: 'expense', label: '记一笔开销', prompt: '/记一笔开销 ' },
  { id: 'parcel', label: '查快递进度', prompt: '/查快递进度 ' },
];

export function MultiFunctionalComposer({
  threadId,
  value,
  onChangeText,
  isAgentStreaming,
  attachments,
  quoteReply,
  mentioned,
  onClearQuote,
  onAddMention,
  onRemoveMention,
  onAddAttachments,
  onRemoveAttachment,
  onUpdateAttachment,
  onSend,
  onStopStreaming,
  onOpenRealtimeVoice,
  onPickImage,
  onPickFile,
  onCapturePhoto,
  onPickLocation,
  clipboardHint,
  onAcceptClipboard,
  shareOcr,
  onToggleShareRoute,
}: Props) {
  const palette = useFlatPalette();
  const sheets = useSheetBus();
  const isDark = useColorScheme() === 'dark';
  const blurTarget = useComposerBlurTarget();
  const ui = useComposerUi();
  const [focused, setFocused] = useState(false);
  /** Why dictation failed, surfaced inline rather than silently reverting. */
  const [dictationError, setDictationError] = useState<string | null>(null);
  /** True while the clip is being uploaded and transcribed by the backend. */
  const [transcribing, setTranscribing] = useState(false);
  /** Live partial transcript from the device recognizer. */
  const [partial, setPartial] = useState('');

  /**
   * Dictation runs on two tracks, and the device recognizer is the one that
   * makes it feel live.
   *
   * `expo-speech-recognition` drives the platform recognizer (Google's here),
   * which emits partial results as you speak — that is the "边说边出字" part.
   * DeepSeek's ASR cannot do that: it accepts one whole file and returns one
   * JSON result, with no streaming endpoint.
   *
   * So the recognizer also persists the audio (`recordingOptions.persist`).
   * On Android that writes 16 kHz WAV, which is exactly what DeepSeek wants.
   * If the recognizer produces nothing — no service, noisy room, an immediate
   * `error` — the saved file is uploaded as a fallback and its transcript
   * replaces the live one.
   */
  const [recordingPath, setRecordingPath] = useState<string | null>(null);
  /**
   * Guards against a press/release race: starting the recognizer is async, so a
   * very quick tap can release before it has begun.
   */
  const startingRef = useRef<Promise<void> | null>(null);
  const holdingRef = useRef(false);
  const partialRef = useRef('');
  const recordingPathRef = useRef<string | null>(null);
  const [userSkills, setUserSkills] = useState<
    Array<{ id: string; label: string; prompt: string }>
  >([]);
  const inputRef = useRef<any>(null);
  const lastSubmitAtRef = useRef(0);

  /**
   * A choice card's "都不是 / 直接输入" tap cannot reach this ref, so it bumps a
   * counter in the store. Watching the counter (not a boolean) keeps repeat
   * requests working.
   */
  const composerFocusRequest = useMuseStore((s) => s.composerFocusRequest);
  useEffect(() => {
    if (composerFocusRequest === 0) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [composerFocusRequest]);

  // --- live partials from the device recognizer ------------------------------
  useSpeechRecognitionEvent('result', (event) => {
    const said = event.results?.[0]?.transcript ?? '';
    partialRef.current = said;
    setPartial(said);
  });

  // The recorder writes the clip here; Android produces 16 kHz WAV. Mirrored
  // into a ref because `stopDictation` reads it right after an await, where the
  // state update may not have committed yet.
  useSpeechRecognitionEvent('audioend', (event) => {
    if (!event.uri) return;
    recordingPathRef.current = event.uri;
    setRecordingPath(event.uri);
  });

  useSpeechRecognitionEvent('error', (event) => {
    // Do not surface this immediately: the persisted audio may still transcribe
    // fine on the backend, so the release path gets to decide.
    console.warn('[dictation] recognizer error', event.error, event.message);
  });

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => ui.setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => ui.setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [ui]);

  const hasText = value.trim().length > 0;
  const hasAttachments = attachments.length > 0;
  const hasUploadingAttachment = attachments.some((item) => item.uploadProgress < 100);

  // Level lives in a SharedValue, not state: metering updates ~16x/s and
  // re-rendering the composer that often made typing lag while dictating.
  // Level is fed by the recognizer's `volumechange` event; it lands every 60ms
  // and is written into a SharedValue so it never re-renders the composer.
  const dictationVolume = useDictationVolume(ui.dictating);

  const mode: ComposerMode = ui.dictating
    ? 'dictating'
    : hasText || hasAttachments
      ? 'typing'
      : isAgentStreaming
        ? 'streaming'
        : 'idle';

  /**
   * On-device suggestion strip (v2 spec 2.1). Idle state gets context-grounded
   * prompts; right after a cloud reply it switches to one-tap follow-ups. The
   * hook yields immediately while typing / dictating / streaming.
   */
  const suggestions = useComposerSuggestions({
    threadId,
    inputValue: value,
    isAgentStreaming,
    isDictating: ui.dictating,
    clipboardHint,
  });

  /**
   * Hold-to-talk keeps the mic mounted while recording.
   *
   * `mode` drives the text field vs. waveform swap, but the mic button itself
   * must stay in place for the whole gesture: if it unmounts when recording
   * starts, the element the finger is holding disappears and `onPressOut` never
   * fires — the release that should end the recording is lost.
   */
  const micMounted = mode === 'idle' || mode === 'dictating' || transcribing;

  const slashOpen = value.startsWith('/') && !value.includes(' ');
  const atIndex = value.lastIndexOf('@');
  const atOpen = atIndex >= 0 && !value.slice(atIndex).includes(' ');
  const slashQuery = slashOpen ? value.slice(1).toLowerCase() : '';
  const atQuery = atOpen ? value.slice(atIndex + 1).toLowerCase() : '';

  const artifacts = useMuseStore((s) => s.artifacts);
  const goals = useMuseStore((s) => s.goals);
  const mentionCandidates: MentionRef[] = [
    ...artifacts.map((a) => ({
      id: a.id,
      title: a.title,
      kind: 'artifact' as const,
      fileUrl: a.fileUrl,
    })),
    ...goals.map((g) => ({
      id: g.id,
      title: g.title,
      kind: 'goal' as const,
    })),
  ];

  const skillMatches = [...builtinSkills, ...userSkills].filter((skill) =>
    skill.label.toLowerCase().includes(slashQuery),
  );
  const mentionMatches = mentionCandidates
    .filter((item) => item.title.toLowerCase().includes(atQuery))
    .slice(0, 12);

  // Pull the user's crystallized skills the first time the slash panel opens.
  useEffect(() => {
    ui.setSlashOpen(slashOpen || atOpen);
    if (!slashOpen || userSkills.length > 0) return;
    let cancelled = false;
    void apiFetch<{ items?: Array<{ id: string; name: string; slashCommand: string }> }>(
      '/v1/skills/active',
    )
      .then((payload) => {
        if (cancelled) return;
        setUserSkills(
          (payload.items ?? []).map((skill) => ({
            id: `skill-${skill.id}`,
            label: `${skill.slashCommand} · ${skill.name}`,
            prompt: `${skill.slashCommand} `,
          })),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slashOpen, userSkills.length, ui]);

  useEffect(() => {
    ui.setComposerFocused(focused);
  }, [focused, ui]);

  useEffect(() => {
    ui.setDictating(ui.dictating);
  }, [ui]);

  /**
   * Press: start the device recognizer.
   *
   * It emits partial results while you speak (the live transcript) and, because
   * `recordingOptions.persist` is on, also writes the audio to disk. That file
   * is the backend fallback: Android persists 16 kHz WAV, which DeepSeek accepts
   * directly.
   */
  function startDictation() {
    setDictationError(null);
    setPartial('');
    partialRef.current = '';
    setRecordingPath(null);
    recordingPathRef.current = null;
    holdingRef.current = true;

    const start = (async () => {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setDictationError('未授予麦克风权限，点击此处查看授权引导');
        holdingRef.current = false;
        sheets.openPermissionPrimer('microphone', {
          reasonOverride: '按住说话需要使用麦克风权限，开启后即可实时语音转文字。',
        });
        return;
      }

      // Prefer a recognizer that is not Muse's own service. Muse declares one
      // for the assistant role, and resolving back to it yields an immediate
      // error — the old "mic flashes and reverts" bug.
      const services = ExpoSpeechRecognitionModule.getSpeechRecognitionServices?.() ?? [];
      const external = services.filter((pkg) => pkg !== APP_PACKAGE);

      if (holdingRef.current) ui.setDictating(true);
      ExpoSpeechRecognitionModule.start({
        lang: 'zh-CN',
        interimResults: true,
        continuous: true,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 60 },
        // Keep the audio: the fallback path uploads it when live recognition
        // yields nothing.
        recordingOptions: { persist: true },
        ...(external[0] ? { androidRecognitionServicePackage: external[0] } : {}),
      });
    })().catch((error: unknown) => {
      holdingRef.current = false;
      ui.setDictating(false);
      setDictationError(
        error instanceof Error ? `无法开始语音识别：${error.message}` : '无法开始语音识别',
      );
    });

    startingRef.current = start;
  }

  /**
   * Release-time local pass (v2 spec 2.2).
   *
   * Strips spoken fillers and, when the utterance is a pure-local command
   * ("记个灵感：…", "20 分钟后提醒我关火"), executes it on the spot instead of
   * sending it to the cloud. Everything else lands in the input as cleaned text.
   */
  async function commitDictation(transcript: string) {
    const raw = transcript.trim();
    if (!raw) return;

    const routed = await cleanupVoiceAndRoute(raw).catch(() => null);
    const text = routed?.cleanedText?.trim() || raw;

    if (routed?.fastAction === 'save_idea') {
      const title = (routed.extractedTitle || text).slice(0, 60);
      const idea = {
        id: `idea-${Date.now()}`,
        title,
        description: '',
        category: 'productivity' as const,
        contextHint: '语音速记',
        promptToRun: title,
        createdAt: new Date().toISOString(),
      };
      useMuseStore.getState().addIdea(idea);
      indexCapturedIdea(idea);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast('已记入灵感');
      return;
    }

    if (routed?.fastAction === 'set_reminder' && routed.delayMinutes) {
      const label = (routed.extractedTitle || text).slice(0, 40);
      const result = await setNativeTimer(routed.delayMinutes * 60, label).catch(() => null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(
        result?.ok === false
          ? (result.message ?? '设置提醒失败')
          : `已设置 ${routed.delayMinutes} 分钟后的提醒`,
        result?.ok === false ? 'error' : 'done',
      );
      return;
    }

    onChangeText(`${value}${text}`);
  }

  /**
   * Release: settle the live transcript, or fall back to the backend.
   *
   * The recognizer's own result is preferred — it is instant and needs no
   * network. Only when it produced nothing usable does the persisted clip get
   * uploaded to the backend ASR.
   */
  async function stopDictation() {
    holdingRef.current = false;
    await startingRef.current?.catch(() => undefined);
    startingRef.current = null;

    ui.setDictating(false);

    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // Already stopped by the platform.
    }

    // `audioend` may land a moment after `stop()`; give it a beat before
    // deciding there is no file.
    await new Promise((resolve) => setTimeout(resolve, 260));

    const live = partialRef.current.trim();
    if (live) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setPartial('');
      await commitDictation(live);
      return;
    }

    // No live result: transcribe the persisted clip on the server.
    const clip = recordingPathRef.current;
    if (!clip) {
      setDictationError('没有识别到语音内容，请重试');
      return;
    }

    setTranscribing(true);
    try {
      const { text } = await transcribeAudio({
        uri: clip,
        name: 'clip.wav',
        mimeType: 'audio/wav',
      });
      const said = text.trim();
      if (!said) {
        setDictationError('没有识别到语音内容，请靠近麦克风重试');
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await commitDictation(said);
    } catch (error) {
      setDictationError(
        error instanceof Error ? `语音识别失败：${error.message}` : '语音识别失败',
      );
    } finally {
      setTranscribing(false);
    }
  }

  function submit() {
    if ((!hasText && !hasAttachments) || hasUploadingAttachment) return;
    const now = Date.now();
    if (now - lastSubmitAtRef.current < 500) return;
    lastSubmitAtRef.current = now;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSend({
      text: value,
      attachments,
      quoteMessageId: quoteReply?.messageId,
      mentionedIds: mentioned.map((item) => item.id),
    });
  }

  /**
   * Contextual pills fill the input so the user can edit before sending;
   * follow-up pills are meant to fire immediately.
   */
  function selectSuggestion(item: ComposerSuggestionItem) {
    suggestions.dismiss();
    if (!item.sendImmediately) {
      onChangeText(item.prompt);
      inputRef.current?.focus();
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSend({
      text: item.prompt,
      attachments,
      quoteMessageId: quoteReply?.messageId,
      mentionedIds: mentioned.map((entry) => entry.id),
    });
  }

  return (
    <View style={styles.wrap}>
      <AnimatePresence>
        {slashOpen && skillMatches.length > 0 && (
          <MotiView
            key="skill-panel"
            from={{ opacity: 0, translateY: 12, scale: 0.97 }}
            animate={{ opacity: 1, translateY: 0, scale: 1 }}
            exit={{ opacity: 0, translateY: 8, scale: 0.97 }}
            transition={MotionPresets.springSmooth}
            style={[styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <ScrollView style={{ maxHeight: 200 }}>
              {skillMatches.map((skill) => (
                <Pressable
                  key={skill.id}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onChangeText(skill.prompt);
                    inputRef.current?.focus();
                  }}
                  style={[styles.panelRow, { backgroundColor: palette.primarySoft }]}>
                  <Sparkles size={15} color={palette.primary} />
                  <Text style={{ color: palette.text, fontSize: 14 }}>{skill.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </MotiView>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {atOpen && mentionMatches.length > 0 && (
          <MotiView
            key="mention-panel"
            from={{ opacity: 0, translateY: 12, scale: 0.97 }}
            animate={{ opacity: 1, translateY: 0, scale: 1 }}
            exit={{ opacity: 0, translateY: 8, scale: 0.97 }}
            transition={MotionPresets.springSmooth}
            style={[styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <ScrollView style={{ maxHeight: 200 }}>
              {mentionMatches.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    const beforeAt = value.slice(0, atIndex);
                    if (onAddMention) {
                      onAddMention(item);
                      onChangeText(beforeAt);
                    } else {
                      onChangeText(`${beforeAt}@${item.title} `);
                    }
                    inputRef.current?.focus();
                  }}
                  style={styles.panelRow}>
                  {item.kind === 'goal' ? (
                    <Target size={15} color={palette.primary} />
                  ) : (
                    <Layers size={15} color={palette.primary} />
                  )}
                  <Text numberOfLines={1} style={{ color: palette.text, fontSize: 14, flex: 1 }}>
                    {item.title}
                  </Text>
                  <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>
                    {item.kind === 'goal' ? '目标' : '资料'}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </MotiView>
        )}
      </AnimatePresence>

      {quoteReply ? (
        <View
          testID="composer-quote-card"
          style={[
            styles.quote,
            { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          ]}>
          <View style={[styles.quoteBar, { backgroundColor: palette.primary }]} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <CornerDownRight size={13} color={palette.primary} />
              <Text numberOfLines={1} style={{ color: palette.primary, fontSize: 11.5, fontWeight: '600', flexShrink: 1 }}>
                {quoteReply.kind === 'briefing'
                  ? `引用简报${quoteReply.title ? ` · ${quoteReply.title}` : ''}`
                  : quoteReply.kind === 'document'
                    ? `引用资料${quoteReply.title ? ` · ${quoteReply.title}` : ''}`
                    : quoteReply.role === 'user'
                      ? '引用你的消息'
                      : '引用 Muse 回复'}
              </Text>
            </View>
            <Text numberOfLines={2} style={{ color: palette.textSecondary, fontSize: 12.5, lineHeight: 17 }}>
              {quoteReply.previewText}
            </Text>
          </View>
          <Pressable hitSlop={8} onPress={onClearQuote} accessibilityLabel="取消引用">
            <X size={15} color={palette.textSecondary} />
          </Pressable>
        </View>
      ) : null}

      {clipboardHint ? (
        <Pressable
          onPress={onAcceptClipboard}
          style={[styles.clipboard, { backgroundColor: palette.primarySoft }]}>
          <Text style={{ color: palette.primary, fontSize: 12 }}>识别到 {clipboardHint}，点击使用</Text>
        </Pressable>
      ) : null}

      {mentioned.length > 0 ? (
        <View style={styles.chipRow}>
          {mentioned.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => onRemoveMention(item.id)}
              style={[styles.chip, { backgroundColor: palette.primarySoft }]}>
              <Text style={{ color: palette.primary, fontSize: 12 }}>@{item.title}</Text>
              <X size={11} color={palette.primary} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {shareOcr ? (
        <Pressable
          testID="share-ocr-route"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onToggleShareRoute?.();
          }}
          style={[styles.shareRoute, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
          <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>
            {shareOcr.mode === 'text'
              ? `已本地识别 ${shareOcr.chars} 字 · 改用原图`
              : '原图模式 · 改用本地文字'}
          </Text>
        </Pressable>
      ) : null}

      {attachments.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.attachRow}>
          <AnimatePresence>
            {attachments.map((item) => (
              <MotiView
                key={item.id}
                from={{ opacity: 0, scale: 0.72 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={MotionPresets.springSnappy}
                layout={LinearTransition.springify().damping(24).stiffness(320)}
                style={[styles.attachCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                {item.kind === 'image' ? (
                  <Image
                    source={{ uri: item.uri }}
                    style={{ width: 62, height: 62, borderRadius: 13 }}
                    resizeMode="cover"
                  />
                ) : item.kind === 'location' ? (
                  <>
                    <MapPin size={22} color={palette.textSecondary} />
                    <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 10, maxWidth: 52 }}>
                      {item.name}
                    </Text>
                  </>
                ) : (
                  <>
                    <FileText size={22} color={palette.textSecondary} />
                    <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 10, maxWidth: 52 }}>
                      {item.name}
                    </Text>
                  </>
                )}
                {/* Upload progress: a thin bar under the name. 100 is the
                    resting state, so anything below it means bytes are still
                    moving and the chip is not yet safe to send. */}
                {item.uploadProgress < 100 ? (
                  <View style={[styles.attachProgressTrack, { backgroundColor: palette.border }]}>
                    <View
                      style={[
                        styles.attachProgressFill,
                        {
                          backgroundColor: palette.primary,
                          width: `${Math.max(4, item.uploadProgress)}%`,
                        },
                      ]}
                    />
                  </View>
                ) : null}
                <Pressable onPress={() => onRemoveAttachment(item.id)} style={styles.attachRemove}>
                  <X size={11} color="#FFFFFF" />
                </Pressable>
              </MotiView>
            ))}
          </AnimatePresence>
        </ScrollView>
      ) : null}

      <AnimatePresence>
        {ui.attachOpen && (
          <MotiView
            key="attach-panel"
            from={{ opacity: 0, translateY: 16 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: 16 }}
            transition={MotionPresets.springSmooth}
            style={[styles.attachPanel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            {[
              { icon: Camera, label: '拍照', handler: onCapturePhoto ?? onPickImage },
              { icon: ImageIcon, label: '相册', handler: onPickImage },
              { icon: FileText, label: '文件', handler: onPickFile },
              { icon: MapPin, label: '位置', handler: onPickLocation ?? (async () => []) },
            ].map(({ icon: Icon, label, handler }, index) => (
              <MotiView
                key={label}
                from={{ opacity: 0, translateY: 16 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{ ...MotionPresets.springSmooth, delay: index * 35 } as never}>
                <Pressable
                  onPress={async () => {
                    ui.setAttachOpen(false);
                    const items = await handler();
                    if (items.length > 0) onAddAttachments(items);
                  }}
                  style={styles.attachItem}>
                  <View style={[styles.attachItemIcon, { backgroundColor: palette.surfaceAlt }]}>
                    <Icon size={18} color={palette.textSecondary} />
                  </View>
                  <Text style={{ color: palette.textSecondary, fontSize: 11 }}>{label}</Text>
                </Pressable>
              </MotiView>
            ))}
          </MotiView>
        )}
      </AnimatePresence>

      {/* Dictation failure. Without this the recognizer's `end` simply reverted
          the composer to typing and the mic tap looked like it did nothing. */}
      {dictationError ? (
        <Pressable
          onPress={() => {
            if (dictationError.includes('麦克风权限')) {
              sheets.openPermissionPrimer('microphone');
            }
            setDictationError(null);
          }}
          style={[styles.dictationError, { backgroundColor: palette.warningSoft }]}>
          <Text style={{ color: palette.danger, fontSize: 12 }} numberOfLines={2}>
            {dictationError}（点击关闭）
          </Text>
        </Pressable>
      ) : null}

      <SuggestionStrip
        items={suggestions.items}
        mode={suggestions.mode}
        onSelect={selectSuggestion}
        onDismiss={suggestions.dismiss}
      />

      {/* Floating frosted capsule.
          On Android, expo-blur only blurs when `blurMethod` is set — the
          default 'none' renders a flat translucent rectangle, which is why the
          composer previously looked like a plain grey box. */}
      <View
        style={[
          styles.barShadow,
          { shadowColor: palette.glassShadow },
          focused && { shadowOpacity: 0.14 },
        ]}>
        <Animated.View
          layout={LinearTransition.springify().damping(24).stiffness(320)}
          style={[
            styles.bar,
            {
              borderColor: focused ? palette.primary : palette.glassBorder,
            },
          ]}>
          <BlurView
            intensity={60}
            tint={isDark ? 'dark' : 'light'}
            blurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
            blurTarget={blurTarget ?? undefined}
            style={[StyleSheet.absoluteFill, styles.barBlur]}
          />
          {/* Tint sits *above* the blur so the capsule keeps its brightness. */}
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.barTint, { backgroundColor: palette.glassFill }]}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.barRim, { borderColor: palette.glassRim }]}
          />

        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            ui.setAttachOpen(!ui.attachOpen);
          }}
          style={[styles.plusButton, { backgroundColor: palette.glassRim }]}>
          <MotiView
            animate={{ rotate: ui.attachOpen ? '45deg' : '0deg' }}
            transition={MotionPresets.springSnappy}>
            <Plus size={20} color={palette.textSecondary} />
          </MotiView>
        </Pressable>

        {mode === 'dictating' ? (
          <View style={styles.dictation}>
            <DictationWaveform
              active={mode === 'dictating'}
              volume={dictationVolume}
              barCount={14}
              maxHeight={26}
              minHeight={3}
              barWidth={3}
              barGap={3}
              color={palette.primary}
              inactiveColor={palette.border}
            />
            <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 12, flex: 1, marginLeft: 8 }}>
              {/* Hold-to-talk: releasing is the only way to finish, so the hint
                  names that action rather than offering separate buttons. */}
              {/* Live partials as you speak; the fallback upload only starts
                  after release when nothing was recognised. */}
              {transcribing
                ? '识别中…'
                : partial || '按住说话…'}
            </Text>
          </View>
        ) : (
          <TextInput
            ref={inputRef}
            testID="composer-input"
            value={value}
            onChangeText={onChangeText}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="给 Muse 发消息…"
            placeholderTextColor={palette.textTertiary}
            multiline
            maxLength={4000}
            textAlignVertical="center"
            style={[
              styles.input,
              { color: palette.text },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as never) : null,
            ]}
          />
        )}

        {/* Press-and-hold to talk. `onPressIn`/`onPressOut` rather than a toggle:
            hold-to-talk is the gesture people already use, and it makes the
            "nothing appears until I let go" behaviour self-evident.
            Long-press is suppressed so the hold does not also trigger it. */}
        {micMounted ? (
          <Pressable
            disabled={transcribing}
            onPress={() => {
              // Tapping the mic when there is text would otherwise start a
              // recording the user did not ask for; send instead.
              if (mode === 'typing') {
                submit();
                return;
              }
            }}
            onPressIn={() => {
              if (mode === 'typing' || transcribing) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              startDictation();
            }}
            onPressOut={() => {
              if (mode === 'typing' || transcribing) return;
              void stopDictation();
            }}
            delayLongPress={100000}
            style={[
              styles.micButton,
              // While recording the button is the thing being held, so it reads
              // as active rather than merely present.
              mode === 'dictating' && { backgroundColor: palette.primarySoft },
            ]}>
            {transcribing || mode === 'dictating' ? (
              <AudioLines size={19} color={palette.primary} />
            ) : (
              <Mic size={19} color={palette.textSecondary} />
            )}
          </Pressable>
        ) : null}

        <AnimatePresence exitBeforeEnter>
          {mode === 'typing' ? (
            <MotiView
              key="send"
              from={{ opacity: 0, scale: 0.5, rotate: '45deg' }}
              animate={{ opacity: 1, scale: 1, rotate: '0deg' }}
              exit={{ opacity: 0, scale: 0.5, rotate: '45deg' }}
              transition={MotionPresets.springSnappy}>
              <Pressable
                testID="composer-send"
                disabled={hasUploadingAttachment}
                onPress={submit}
                style={[
                  styles.actionButton,
                  { backgroundColor: palette.primary, opacity: hasUploadingAttachment ? 0.5 : 1 },
                ]}>
                <ArrowUp size={18} color="#FFFFFF" strokeWidth={2.4} />
              </Pressable>
            </MotiView>
          ) : mode === 'streaming' ? (
            <MotiView
              key="stop"
              from={{ opacity: 0, scale: 0.5 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.5 }}
              transition={MotionPresets.springSnappy}>
              <Pressable
                onPress={onStopStreaming}
                style={[styles.actionButton, { backgroundColor: palette.primarySoft }]}>
                <Square size={14} color={palette.primary} fill={palette.primary} />
              </Pressable>
            </MotiView>
          ) : (
            <MotiView
              key="voice"
              from={{ opacity: 0, scale: 0.5, rotate: '-45deg' }}
              animate={{ opacity: 1, scale: 1, rotate: '0deg' }}
              exit={{ opacity: 0, scale: 0.5, rotate: '-45deg' }}
              transition={MotionPresets.springSnappy}>
              <Pressable
                onPress={onOpenRealtimeVoice}
                style={[styles.actionButton, { backgroundColor: palette.primarySoft }]}>
                <AudioLines size={18} color={palette.primary} />
              </Pressable>
            </MotiView>
          )}
        </AnimatePresence>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginHorizontal: 12 },
  dictationError: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  panel: { borderWidth: 1, borderRadius: 20, padding: 6 },
  panelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 10, borderRadius: 12 },
  quote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quoteBar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  clipboard: { borderRadius: FlatRadii.pill, paddingHorizontal: 12, paddingVertical: 7, alignSelf: 'flex-start' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: FlatRadii.pill, paddingHorizontal: 10, paddingVertical: 5 },
  shareRoute: {
    alignSelf: 'flex-start',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  attachRow: { gap: 8 },
  attachCard: { width: 64, height: 64, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  attachProgressTrack: {
    width: 52,
    height: 2.5,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 2,
  },
  attachProgressFill: { height: '100%', borderRadius: 2 },
  attachRemove: { position: 'absolute', top: 3, right: 3, width: 18, height: 18, borderRadius: 9, backgroundColor: 'rgba(17,19,24,0.72)', alignItems: 'center', justifyContent: 'center' },
  attachPanel: { flexDirection: 'row', justifyContent: 'space-around', borderWidth: 1, borderRadius: 20, paddingVertical: 14 },
  attachItem: { alignItems: 'center', gap: 6 },
  attachItemIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  barShadow: {
    borderRadius: 28,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    // elevation needs an opaque background on Android; the BlurView inside
    // provides it, so the shadow lands on the capsule silhouette.
    elevation: 10,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    minHeight: LayoutMetrics.COMPOSER_MIN_HEIGHT,
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 4,
    overflow: 'hidden',
  },
  barBlur: { borderRadius: 28 },
  barTint: { borderRadius: 28 },
  barRim: { borderRadius: 28, borderWidth: 1 },
  plusButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 36, maxHeight: 116, fontSize: 15, lineHeight: 20, paddingVertical: 8 },
  micButton: { width: 34, height: 36, alignItems: 'center', justifyContent: 'center' },
  actionButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dictation: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 36 },
});
