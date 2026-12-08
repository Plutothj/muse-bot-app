import { LinearGradient } from 'expo-linear-gradient';
import { AudioLines, PanelLeft, SlidersHorizontal } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';
import { useMuseStore } from '@/src/store/useMuseStore';

export function MuseHeader() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const status = useMuseStore((s) => s.status);
  const running = status.state === 'thinking' || status.state === 'working';
  const waiting = status.state === 'waiting_approval';

  const avatar = (
    <View style={[styles.avatar, { backgroundColor: palette.accentSoft }]}>
      <Text style={[styles.avatarText, { color: palette.accentPrimary }]}>M</Text>
    </View>
  );

  return (
    <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="侧边对话" style={styles.iconButton}>
        <PanelLeft size={22} color={palette.textSecondary} strokeWidth={1.75} />
      </Pressable>

      <Pressable accessibilityRole="button" accessibilityLabel="活动与权限" style={styles.identity}>
        {running ? (
          <LinearGradient colors={[...Colors.museAuraGradient]} style={styles.aura}>
            {avatar}
          </LinearGradient>
        ) : (
          avatar
        )}
        <View style={styles.identityText}>
          <Text style={[styles.name, { color: palette.textPrimary }]}>Muse</Text>
          <Text
            style={[
              styles.status,
              { color: waiting ? palette.statusWarning : palette.textSecondary },
            ]}>
            {status.statusText}
          </Text>
        </View>
      </Pressable>

      <Pressable accessibilityRole="button" accessibilityLabel="语音模式" style={styles.iconButton}>
        <AudioLines size={22} color={palette.textSecondary} strokeWidth={1.75} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="设置" style={styles.iconButton}>
        <SlidersHorizontal size={22} color={palette.textSecondary} strokeWidth={1.75} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: { width: 32, alignItems: 'center' },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: Spacing.sm },
  aura: { padding: 2, borderRadius: Radius.pill },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '700' },
  identityText: { flex: 1 },
  name: { ...Typography.headerTitle },
  status: { ...Typography.headerStatus },
});
