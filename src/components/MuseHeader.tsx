import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { AudioLines, PanelLeft, SlidersHorizontal } from 'lucide-react-native';
import { MotiView } from 'moti';
import type React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MuseBall } from '@/src/components/museBall/MuseBall';
import { emotionForState } from '@/src/services/agentStatus';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Shadows, Spacing, Typography } from '@/src/theme/tokens';
import { Hairline, HeaderMetrics } from '@/src/theme/surfaces';

function StatusDot({ palette, state }: { palette: Palette; state: string }) {
  const color =
    state === 'waiting_approval'
      ? palette.statusWarning
      : state === 'thinking' || state === 'working'
        ? palette.statusRunning
        : palette.textTertiary;
  return <View style={[styles.dot, { backgroundColor: color }]} />;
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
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
  badgeColor,
  showBadge = false,
  backToChat = false,
  title,
}: {
  onActivityPress?: () => void;
  onDrawerPress?: () => void;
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
  const running = status.state === 'thinking' || status.state === 'working';
  const waiting = status.state === 'waiting_approval';

  const avatar = <MuseBall emotion={emotionForState(status.state)} size={38} />;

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
            scheme === 'dark' ? 'rgba(11,12,15,0.94)' : 'rgba(255,255,255,0.95)',
        },
      ]}>
      <View style={[styles.content, { borderBottomColor: Hairline[scheme] }]}>
        <Pressable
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
            onActivityPress?.();
          }}
          style={styles.identity}>
          {running ? (
            <View style={[styles.aura, Shadows.sm, { borderColor: palette.accentPrimary }]}>
              {avatar}
            </View>
          ) : (
            <View style={Shadows.sm}>{avatar}</View>
          )}
          <View style={styles.identityText}>
            <Text style={[styles.name, { color: palette.textPrimary }]} numberOfLines={1}>
              {title ?? 'Muse'}
            </Text>
            <View style={styles.statusRow}>
              <StatusDot palette={palette} state={status.state} />
              <MotiView
                key={status.statusText}
                from={{ opacity: 0, translateY: 4 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{ type: 'timing', duration: 200 } as any}
                style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={[
                    styles.status,
                    { color: waiting ? palette.statusWarning : palette.textSecondary },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail">
                  {status.statusText}
                </Text>
              </MotiView>
            </View>
          </View>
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
  aura: { padding: 2, borderRadius: Radius.pill, borderWidth: 2 },
  identityText: { flex: 1, justifyContent: 'center', minWidth: 0 },
  name: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
    includeFontPadding: false,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    // `flex: 1` inside a column MotiView collapsed the text box and clipped the
    // descenders; the row above already owns the horizontal flex.
    includeFontPadding: false,
  },
});
