import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';

/**
 * Global aurora backdrop. Sits once at the app root so every screen shares the
 * same soft gradient, instead of each page painting its own.
 */
export function AuroraBackground({ children }: { children: React.ReactNode }) {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  const top = isDark ? 0.2 : 0.14;
  const mid = isDark ? 0.16 : 0.11;

  return (
    <View style={[styles.root, { backgroundColor: isDark ? '#0B0C0F' : '#FFFFFF' }]}>
      {/* One continuous wash covering the entire screen: no top-only band that
          hard-cuts into flat canvas halfway down. */}
      <LinearGradient
        pointerEvents="none"
        colors={[`rgba(96,165,250,${top})`, `rgba(96,165,250,${mid})`, `rgba(96,165,250,${mid})`, `rgba(96,165,250,${mid * 0.9})`]}
        locations={[0, 0.32, 0.68, 1]}
        start={{ x: 0.12, y: 0 }}
        end={{ x: 0.88, y: 1 }}
        style={styles.aurora}
      />
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  aurora: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  content: { flex: 1 },
});
