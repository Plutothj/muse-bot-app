import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { FlatPalette } from '@/src/theme/flat';

/**
 * Global backdrop: pure canvas (`#FFFFFF` in light, `#0B0C0F` in dark) with a
 * whisper-light ice-blue breathing halo at the very top that melts completely
 * into pure canvas — never casting a grey tint over the screen.
 */
export function AuroraBackground({ children }: { children: React.ReactNode }) {
  const scheme = useColorScheme();
  const palette = FlatPalette[scheme];

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <LinearGradient
        pointerEvents="none"
        colors={[palette.chatAuraStart, palette.chatAuraMid, palette.chatAuraEnd]}
        locations={[0, 0.45, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.topHalo}
      />
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topHalo: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 240,
  },
  content: { flex: 1 },
});
