import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';

import { DictationWaveform, useDictationVolume } from './DictationWaveform';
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
import {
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
import { LayoutMetrics, useComposerBlurTarget, useComposerUi } from './ComposerUi';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import { APP_PACKAGE } from '@/src/constants/app';
import { MotionPresets } from '@/src/theme/motion';

export type ComposerMode = 'idle' | 'streaming' | 'typing' | 'dictating';

export type ComposerAttachment = {
  id: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
  uri: string;
  name: string;
  uploadProgress: number;
};

export type QuoteReplyRef = {
  messageId: string;
  role: 'user' | 'agent';
  previewText: string;
};

export type MentionRef = {
  id: string;
  title: string;
  kind: 'goal' | 'artifact';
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

const mentionCandidates: MentionRef[] = [
  { id: 'g1', title: '半马备赛计划', kind: 'goal' },
  { id: 'art1', title: '12月开支追踪器', kind: 'artifact' },
  { id: 'art2', title: '日本旅行行程单', kind: 'artifact' },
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
}: Props) {
  const palette = useFlatPalette();
  const isDark = useColorScheme() === 'dark';
  const blurTarget = useComposerBlurTarget();
  const ui = useComposerUi();
  const [focused, setFocused] = useState(false);
  const [transcript, setTranscript] = useState('');
  /** Why dictation stopped, surfaced inline rather than silently reverting. */
  const [dictationError, setDictationError] = useState<string | null>(null);
  /**
   * True once *we* asked the recognizer to stop (accept / cancel).
   *
   * `end` fires in that case too, so without this the UI could not distinguish
   * "the user finished" from "the recognizer died on its own" — and the failure
   * path silently flipped the composer back to typing, which is the
   * flash-and-revert the mic button was doing.
   */
  const stopRequestedRef = useRef(false);
  const [userSkills, setUserSkills] = useState<
    Array<{ id: string; label: string; prompt: string }>
  >([]);
  const inputRef = useRef<any>(null);

  useSpeechRecognitionEvent('result', (event) => {
    setTranscript(event.results?.[0]?.transcript ?? '');
  });

  // Without this the recognizer's own failure was invisible: it emits `error`
  // then `end`, and all the app saw was `end`.
  useSpeechRecognitionEvent('error', (event) => {
    const detail = event.message?.trim();
    setDictationError(
      detail
        ? `语音识别失败：${detail}`
        : `语音识别失败（${event.error}）`,
    );
    ui.setDictating(false);
  });

  useSpeechRecognitionEvent('end', () => {
    // A stop we initiated is a normal finish. Anything else means the service
    // ended on its own — keep the reason visible instead of pretending the tap
    // never happened.
    if (!stopRequestedRef.current) {
      setDictationError((current) => current ?? '语音识别意外结束，请重试');
    }
    stopRequestedRef.current = false;
    ui.setDictating(false);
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

  // Level lives in a SharedValue, not state: the recognizer emits every 60ms and
  // re-rendering the composer that often made typing lag while dictating.
  const dictationVolume = useDictationVolume(ui.dictating);

  const mode: ComposerMode = ui.dictating
    ? 'dictating'
    : hasText || hasAttachments
      ? 'typing'
      : isAgentStreaming
        ? 'streaming'
        : 'idle';

  const slashOpen = value.startsWith('/') && !value.includes(' ');
  const atIndex = value.lastIndexOf('@');
  const atOpen = atIndex >= 0 && !value.slice(atIndex).includes(' ');
  const slashQuery = slashOpen ? value.slice(1).toLowerCase() : '';
  const atQuery = atOpen ? value.slice(atIndex + 1).toLowerCase() : '';

  const skillMatches = [...builtinSkills, ...userSkills].filter((skill) =>
    skill.label.toLowerCase().includes(slashQuery),
  );
  const mentionMatches = mentionCandidates.filter((item) =>
    item.title.toLowerCase().includes(atQuery),
  );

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

  async function startDictation() {
    setDictationError(null);
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setDictationError('未授予麦克风/语音识别权限');
        return;
      }

      // Muse declares its own `RecognitionService` because the assistant role
      // requires an `android:recognitionService`. The recognizer library then
      // resolved *that* service, which answered with an immediate error, so the
      // mic flashed and reverted before any audio was captured.
      //
      // Point the recognizer at a real service when one is visible. This is only
      // a preference, never a gate: the list comes from
      // `queryIntentServices`, which is subject to package-visibility rules and
      // can come back empty on a device that does have a recognizer. Deciding
      // "no speech available" from an empty list is what produced the bogus
      // "本机没有可用的语音识别服务" message.
      const services = ExpoSpeechRecognitionModule.getSpeechRecognitionServices?.() ?? [];
      const external = services.filter((pkg) => pkg !== APP_PACKAGE);

      setTranscript('');
      stopRequestedRef.current = false;
      ui.setDictating(true);
      ExpoSpeechRecognitionModule.start({
        lang: 'zh-CN',
        interimResults: true,
        // Without continuous the recognizer ends after the first pause, which
        // made dictating a sentence feel like it kept hanging up on the user.
        continuous: true,
        // The waveform is driven by real input level; without this the bars
        // just looped on a fixed animation regardless of whether anyone spoke.
        // 60ms matches the waveform's spring settling time; slower reads as jerky.
        volumeChangeEventOptions: { enabled: true, intervalMillis: 60 },
        // Skip our own placeholder when a real service is known; otherwise let
        // the library resolve one itself.
        ...(external[0] ? { androidRecognitionServicePackage: external[0] } : {}),
        // Give short phrases a moment before the service declares the utterance
        // finished, so "嗯" or a two-word command is not cut off.
        androidIntentOptions: {
          EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 2000,
          EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 2000,
        },
      });
    } catch (error) {
      ui.setDictating(false);
      setDictationError(
        error instanceof Error ? `语音识别启动失败：${error.message}` : '语音识别启动失败',
      );
    }
  }

  function stopDictation(accept: boolean) {
    stopRequestedRef.current = true;
    ExpoSpeechRecognitionModule.stop();
    ui.setDictating(false);
    if (accept && transcript) {
      onChangeText(`${value}${transcript}`);
    }
    setTranscript('');
  }

  function submit() {
    if (!hasText && !hasAttachments) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSend({
      text: value,
      attachments,
      quoteMessageId: quoteReply?.messageId,
      mentionedIds: mentioned.map((item) => item.id),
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
                    const next = value.slice(0, atIndex) + `@${item.title} `;
                    onChangeText(next);
                    inputRef.current?.focus();
                  }}
                  style={styles.panelRow}>
                  {item.kind === 'goal' ? (
                    <Target size={15} color={palette.primary} />
                  ) : (
                    <Layers size={15} color={palette.primary} />
                  )}
                  <Text style={{ color: palette.text, fontSize: 14 }}>{item.title}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </MotiView>
        )}
      </AnimatePresence>

      {quoteReply ? (
        <View style={[styles.quote, { backgroundColor: palette.surfaceAlt }]}>
          <View style={[styles.quoteBar, { backgroundColor: palette.primary }]} />
          <CornerDownRight size={14} color={palette.textSecondary} />
          <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 12, flex: 1 }}>
            {quoteReply.previewText}
          </Text>
          <Pressable onPress={onClearQuote}>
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
                  <ImageIcon size={22} color={palette.textSecondary} />
                ) : item.kind === 'location' ? (
                  <MapPin size={22} color={palette.textSecondary} />
                ) : (
                  <FileText size={22} color={palette.textSecondary} />
                )}
                <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 10, maxWidth: 52 }}>
                  {item.name}
                </Text>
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
          onPress={() => setDictationError(null)}
          style={[styles.dictationError, { backgroundColor: palette.warningSoft }]}>
          <Text style={{ color: palette.danger, fontSize: 12 }} numberOfLines={2}>
            {dictationError}（点击关闭）
          </Text>
        </Pressable>
      ) : null}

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
              {transcript || '正在聆听…'}
            </Text>
            <Pressable onPress={() => stopDictation(false)} style={styles.dictationButton}>
              <X size={16} color={palette.textSecondary} />
            </Pressable>
            <Pressable onPress={() => stopDictation(true)} style={styles.dictationButton}>
              <Check size={16} color={palette.primary} />
            </Pressable>
          </View>
        ) : (
          <TextInput
            ref={inputRef}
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

        {mode !== 'dictating' ? (
          <Pressable
            onPress={() => {
              if (mode === 'typing') {
                submit();
              } else {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                startDictation();
              }
            }}
            style={styles.micButton}>
            <Mic size={19} color={palette.textSecondary} />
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
              <Pressable onPress={submit} style={[styles.actionButton, { backgroundColor: palette.primary }]}>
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
  quote: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, borderRadius: 14, paddingHorizontal: 10 },
  quoteBar: { width: 3, height: 22, borderRadius: 2 },
  clipboard: { borderRadius: FlatRadii.pill, paddingHorizontal: 12, paddingVertical: 7, alignSelf: 'flex-start' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: FlatRadii.pill, paddingHorizontal: 10, paddingVertical: 5 },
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
  dictationButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
});
