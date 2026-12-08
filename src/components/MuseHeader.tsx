import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { AudioLines, PanelLeft, SlidersHorizontal } from 'lucide-react-native';
import { MotiView } from 'moti';
import type React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MuseBall } from '@/src/components/museBall/MuseBall';
import { emotionForState } from '@/src/services/agentStatus';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Shadows, Spacing, Typography } from '@/src/theme/tokens';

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
      style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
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
  const status = useMuseStore((s) => s.status);
  const running = status.state === 'thinking' || status.state === 'working';
  const waiting = status.state === 'waiting_approval';

  const avatar = <MuseBall emotion={emotionForState(status.state)} size={38} />;

  return (
    <BlurView intensity={70} tint={scheme === 'dark' ? 'dark' : 'light'} style={styles.header}>
      <View style={[styles.content, { borderBottomColor: palette.borderSubtle }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="打开导航"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onDrawerPress?.();
          }}
          style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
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
                from={{ opacity: 0, translateY: 8 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{ type: 'timing', duration: 220 } as any}
                style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.status,
                    { color: waiting ? palette.statusWarning : palette.textSecondary },
                  ]}
                  numberOfLines={1}>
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
  header: { width: '100%' },
  content: {
    height: 64,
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
  avatar: { width: 38, height: 38, borderRadius: 19, overflow: 'hidden' },
  avatarInner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', letterSpacing: -0.5 },
  identityText: { flex: 1 },
  name: { fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: { ...Typography.headerStatus, flex: 1 },
});
