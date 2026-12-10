import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { AudioLines, ChevronDown, ChevronLeft, PanelLeft, SlidersHorizontal, Sparkles } from 'lucide-react-native';
import { MotiView } from 'moti';
import type React from 'react';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
  cancelAnimation,
  Easing as REasing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useComposerFocused } from '@/src/components/chat/composer/ComposerUi';
import { resolveEffectiveModelPreference } from '@/src/api/models';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { MuseText } from '@/src/components/ui/MuseText';
import { EMOTION_CUES, resolveOrbEmotion } from '@/src/services/agentStatus';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { loadOnboarding, orbColorFor } from '@/src/store/useOnboardingStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';
import { Hairline, HeaderMetrics } from '@/src/theme/surfaces';
import type { AgentRunState } from '@/src/types/muse';

/** Live dot: grey idle, blue thinking, green working, amber waiting approval. */
function StatusDot({ palette, state }: { palette: Palette; state: AgentRunState }) {
  const active = state === 'thinking' || state === 'working';
  const color =
    state === 'waiting_approval'
      ? palette.statusWarning
      : state === 'thinking'
        ? palette.accentPrimary
        : state === 'working'
          ? palette.statusRunning
          : palette.textTertiary;

  // Breathing halo runs on the UI thread; no per-frame React state.
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (!active) {
      cancelAnimation(pulse);
      pulse.value = withTiming(0, { duration: 150 });
      return;
    }
    pulse.value = 0;
    pulse.value = withRepeat(
      withTiming(1, { duration: 1100, easing: REasing.out(REasing.ease) }),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [active, pulse]);

  const halo = useAnimatedStyle(() => ({
    opacity: 0.35 * (1 - pulse.value),
    transform: [{ scale: 1 + pulse.value * 1.8 }],
  }));

  return (
    <View style={styles.dotWrap}>
      {active ? (
        <Reanimated.View style={[styles.dotHalo, { backgroundColor: color }, halo]} />
      ) : null}
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

function IconButton({
  label,
  children,
  palette,
  onPress,
}: {
  label: string;
  children: React.ReactNode;
  palette: Palette;
  onPress?: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        styles.iconButton,
        { backgroundColor: pressed ? palette.bgSurfaceElevated : 'transparent' },
      ]}>
      {children}
    </Pressable>
  );
}

export function MuseHeader({
  onActivityPress,
  onDrawerPress,
  onBackToChatPress,
  badgeColor,
  showBadge = false,
  backToChat = false,
  title,
}: {
  onActivityPress?: () => void;
  onDrawerPress?: () => void;
  onBackToChatPress?: () => void;
  badgeColor?: string;
  showBadge?: boolean;
  backToChat?: boolean;
  /** Overrides the Muse name row when a side chat is active. */
  title?: string | null;
}) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const insets = useSafeAreaInsets();
  const status = useMuseStore((s) => s.status);
  const emotionPulse = useMuseStore((s) => s.emotionPulse);
  const activeTool = useMuseStore((s) => s.activeTool);
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const cloudModels = useMuseStore((s) => s.cloudModels);
  const modelPreference = useMuseStore((s) => s.modelPreference);
  const threadModelOverrides = useMuseStore((s) => s.threadModelOverrides);
  const composerFocused = useComposerFocused();
  const sheets = useSheetBus();
  const effectiveModel = resolveEffectiveModelPreference(
    { cloudModels, modelPreference, threadModelOverrides },
    activeThreadId,
  );
  /** 00 睡眠: the agent has been idle, untouched, for a long stretch. */
  const [idleSleep, setIdleSleep] = useState(false);
  const [backChipPressed, setBackChipPressed] = useState(false);
  const [modelChipPressed, setModelChipPressed] = useState(false);
  /** Bumped by any explicit wake so the sleep timer restarts from zero. */
  const [idleEpoch, setIdleEpoch] = useState(0);
  const wake = () => {
    setIdleSleep(false);
    setIdleEpoch((epoch) => epoch + 1);
  };
  const running = status.state === 'thinking' || status.state === 'working';
  const waiting = status.state === 'waiting_approval';
  // Idle + tasks means the agent is working from another surface (automation,
  // cron); that reads differently from a chat reply and deserves its own text.
  const backgroundTasks = status.state === 'idle' ? status.activeTaskCount : 0;
  const statusText =
    waiting && status.pendingApprovalCount > 0
      ? `等待你的批准 (${status.pendingApprovalCount})`
      : backgroundTasks > 0
        ? `后台任务运行中 · ${backgroundTasks} 项`
        : status.statusText;

  // Coming back from the background is a genuine wake-up: 01 唤醒 opens the
  // eyes and then falls through to the state face.
  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      const cameBack = /inactive|background/.test(previous ?? '') && next === 'active';
      previous = next;
      if (cameBack) {
        wake();
        useMuseStore.getState().pulseEmotion(EMOTION_CUES.wakingUp, 1400);
      }
    });
    return () => subscription.remove();
    // `wake` is intentionally omitted: it only touches local state setters,
    // which are stable for the lifetime of the header.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 00 睡眠 after eight minutes of a genuinely untouched idle agent. Eight
  // minutes is long enough that it never fires while the user is reading a
  // reply, and any typing, turn or foreground jump resets it immediately.
  useEffect(() => {
    if (status.state !== 'idle' || composerFocused) {
      setIdleSleep(false);
      return;
    }
    const timer = setTimeout(() => setIdleSleep(true), 8 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [status.state, composerFocused, idleEpoch]);

  // Transient cues (收到任务 / 完成 / 出错) outrank the steady state face, so a
  // turn reads as a sequence of expressions instead of one static ball.
  //
  // `Date.now()` alone was not enough: the header only re-renders when the store
  // value changes, and the store clears `emotionPulse` on its own timer — but a
  // render that happens to land inside the window keeps showing the cue, and the
  // orb could appear stuck. Tracking expiry locally makes the fallback explicit.
  const pulseActive = emotionPulse !== null && emotionPulse.until > Date.now();
  const emotion = resolveOrbEmotion({
    state: status.state,
    activeTool,
    isUserComposing: composerFocused,
    isSleepingContext: idleSleep,
    emotionPulse: pulseActive ? emotionPulse : null,
  });

  // 38px was too small for the expression to register: the whole point of the
  // table is that 待机放空 looks different from 思考中, and at 38px the eye
  // geometry differences are a couple of device pixels. 46 matches the header
  // row height without crowding the title.
  //
  // `interactive={false}`: the surrounding Pressable is the documented entry to
  // Activity & Permissions. The orb's own responder used to swallow that tap.
  const avatar = (
    <MuseBall
      emotion={emotion}
      size={46}
      interactive={false}
      color={orbColorFor(loadOnboarding().orbId)}
    />
  );

  return (
    <BlurView
      intensity={55}
      tint={scheme === 'dark' ? 'dark' : 'light'}
      style={[
        styles.header,
        {
          // Floats above the transcript so content scrolls underneath and the
          // blur picks up its colour. paddingTop (not the row) owns the status
          // bar height, otherwise the system clock gets clipped.
          paddingTop: insets.top + HeaderMetrics.contentPaddingTop,
          paddingBottom: HeaderMetrics.contentPaddingBottom,
          // Near-opaque: without a working blur target the translucent fill
          // let scrolling bubbles show through the status-bar strip. This keeps
          // a hint of warmth while fully masking passing content.
          backgroundColor:
            scheme === 'dark' ? 'rgba(11,12,15,0.84)' : 'rgba(255,255,255,0.84)',
        },
      ]}>
      <View style={[styles.content, { borderBottomColor: Hairline[scheme] }]}>
        <Pressable
          testID="drawer-open-btn"
          accessibilityRole="button"
          accessibilityLabel="打开导航"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onDrawerPress?.();
          }}
          style={[styles.iconButton]}>
          <PanelLeft size={19} color={palette.textSecondary} strokeWidth={1.8} />
          {showBadge ? (
            <View style={[styles.drawerBadge, { backgroundColor: badgeColor ?? palette.accentPrimary }]} />
          ) : null}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="活动与权限"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            // Tapping the orb is also how you wake it from 00 睡眠.
            wake();
            onActivityPress?.();
          }}
          style={styles.identity}>
          {running || waiting ? (
            <View
              style={[
                styles.aura,
                {
                  borderColor: waiting ? palette.statusWarning : palette.accentPrimary,
                  // Explicit circle: without a concrete radius Android draws the
                  // border as a square outline around the 38px orb.
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                },
              ]}>
              {avatar}
            </View>
          ) : (
            // No elevation here: Android draws the shadow from the view's
            // outline, and a square outline behind a round orb showed up as a
            // white box in the header.
            <View style={styles.avatarWrap}>{avatar}</View>
          )}
          <View style={styles.identityText}>
            {/* chrome: the header has a one-line height budget, so it caps the
                system font scale rather than wrapping and clipping. */}
            <MuseText
              variant="chrome"
              style={[styles.name, { color: palette.textPrimary }]}
              numberOfLines={1}>
              {title ?? (loadOnboarding().name.trim() || 'Muse')}
            </MuseText>
            <View style={styles.statusRow}>
              <StatusDot palette={palette} state={status.state} />
              <MotiView
                key={statusText}
                from={{ opacity: 0, translateY: 4 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{ type: 'timing', duration: 200 } as any}
                style={{ flex: 1, minWidth: 0 }}>
                <MuseText
                  variant="chrome"
                  style={[
                    styles.status,
                    {
                      color: waiting
                        ? palette.statusWarning
                        : status.state === 'thinking'
                          ? palette.accentPrimary
                          : palette.textSecondary,
                    },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail">
                  {statusText}
                </MuseText>
              </MotiView>
            </View>
          </View>
        </Pressable>

        {backToChat ? (
          <Pressable
            testID="header-back-main-chat"
            accessibilityRole="button"
            accessibilityLabel="回到主对话"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              if (onBackToChatPress) onBackToChatPress();
              else useMuseStore.getState().setActiveThread('main');
            }}
            onPressIn={() => setBackChipPressed(true)}
            onPressOut={() => setBackChipPressed(false)}
            style={[
              styles.modelChip,
              {
                backgroundColor: backChipPressed ? palette.bgSurfaceElevated : palette.accentSoft,
              },
            ]}>
            <ChevronLeft size={14} color={palette.accentPrimary} strokeWidth={2.2} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: palette.accentPrimary }}>主对话</Text>
          </Pressable>
        ) : null}

        <Pressable
          testID="header-model-picker"
          accessibilityRole="button"
          accessibilityLabel={`切换云端模型与思考等级：${effectiveModel.chipLabel}`}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            sheets.openModelPicker({ threadId: activeThreadId });
          }}
          onPressIn={() => setModelChipPressed(true)}
          onPressOut={() => setModelChipPressed(false)}
          style={[
            styles.modelChip,
            {
              maxWidth: backToChat ? 88 : 114,
              backgroundColor: modelChipPressed
                ? palette.bgSurfaceElevated
                : effectiveModel.isThreadOverride
                  ? palette.accentSoft
                  : palette.bgCanvas,
              borderColor: effectiveModel.isThreadOverride ? palette.accentPrimary : palette.borderSubtle,
            },
          ]}>
          <Sparkles
            size={12}
            color={effectiveModel.isThreadOverride ? palette.accentPrimary : palette.textSecondary}
            strokeWidth={2}
          />
          <MuseText
            variant="chrome"
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.modelChipText,
              {
                color: effectiveModel.isThreadOverride ? palette.accentPrimary : palette.textSecondary,
              },
            ]}>
            {effectiveModel.chipLabel}
          </MuseText>
          <ChevronDown
            size={12}
            color={effectiveModel.isThreadOverride ? palette.accentPrimary : palette.textTertiary}
            strokeWidth={2}
          />
        </Pressable>

        <IconButton label="语音模式" palette={palette} onPress={() => router.push('/voice' as never)}>
          <AudioLines size={19} color={palette.textSecondary} strokeWidth={1.8} />
        </IconButton>
        <IconButton label="设置" palette={palette} onPress={() => router.push('/settings' as never)}>
          <SlidersHorizontal size={19} color={palette.textSecondary} strokeWidth={1.8} />
        </IconButton>
      </View>
    </BlurView>
  );
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, overflow: 'hidden' },
  content: {
    minHeight: HeaderMetrics.minRowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  drawerBadge: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  // Single-hue running ring: a solid brand-colored outline, no gradient sweep.
  // Width/height + radius are set at the call site so the ring stays a circle.
  aura: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  avatarWrap: { borderRadius: Radius.pill },
  identityText: { flex: 1, justifyContent: 'center', minWidth: 0 },
  name: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
    includeFontPadding: false,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  // The halo scales past the dot; a fixed wrapper keeps the text from shifting.
  dotWrap: { width: 10, height: 10, alignItems: 'center', justifyContent: 'center' },
  dotHalo: { position: 'absolute', width: 6, height: 6, borderRadius: 3 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    // `flex: 1` inside a column MotiView collapsed the text box and clipped the
    // descenders; the row above already owns the horizontal flex.
    includeFontPadding: false,
  },
  modelChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modelChipText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    includeFontPadding: false,
    flexShrink: 1,
  },
});
