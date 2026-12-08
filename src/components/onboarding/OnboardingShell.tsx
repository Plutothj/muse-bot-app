import { LinearGradient } from 'expo-linear-gradient';
import { ChevronLeft } from 'lucide-react-native';
import { MotiView } from 'moti';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColorScheme } from '@/components/useColorScheme';
import { MotionPresets } from '@/src/theme/motion';

export const ONBOARD_THEME = {
  light: {
    canvas: '#FFFFFF',
    title: '#111318',
    subtitle: '#5B6270',
    surface: '#F6F7F9',
    border: '#EAECEF',
    track: '#EAECEF',
    accent: '#0064E0',
    accentPressed: '#0050B3',
    chipBg: '#EBF3FF',
    chipBorder: '#BFDBFE',
    ghost: '#5B6270',
    // Frosted brand glass, used by the welcome value cards. A translucent
    // gradient rather than BlurView: Android's blur is a no-op by default and
    // its fallback paints a flat white block behind the label.
    glassGradient: ['rgba(219,234,254,0.86)', 'rgba(235,243,255,0.62)'] as const,
    glassBorder: 'rgba(0,100,224,0.16)',
    glassSheen: 'rgba(255,255,255,0.9)',
    glassIconBg: 'rgba(0,100,224,0.10)',
    blurTint: 'light' as const,
  },
  dark: {
    canvas: '#0B0C0F',
    title: '#F3F5F8',
    subtitle: '#9CA3AF',
    surface: '#181B22',
    border: '#262B36',
    track: '#262B36',
    accent: '#3B82F6',
    accentPressed: '#2563EB',
    chipBg: '#172554',
    chipBorder: '#1E3A8A',
    ghost: '#9CA3AF',
    glassGradient: ['rgba(30,58,138,0.55)', 'rgba(23,37,84,0.34)'] as const,
    glassBorder: 'rgba(96,165,250,0.26)',
    glassSheen: 'rgba(147,197,253,0.35)',
    glassIconBg: 'rgba(96,165,250,0.16)',
    blurTint: 'dark' as const,
  },
} as const;

export type OnboardPalette = {
  [K in keyof typeof ONBOARD_THEME.light]: K extends 'glassGradient'
    ? readonly string[]
    : string;
};

export function useOnboardTheme(): OnboardPalette {
  const scheme = useColorScheme();
  return ONBOARD_THEME[scheme] ?? ONBOARD_THEME.light;
}

export function AuroraBackdrop({ palette, intensity = 0.14 }: { palette: OnboardPalette; intensity?: number }) {
  const isDark = palette.canvas === '#0B0C0F';
  // One soft top wash that keeps a faint tint all the way down, so the screen
  // never hard-cuts from gradient to flat white.
  const bottom = isDark ? 'rgba(96,165,250,0.06)' : 'rgba(96,165,250,0.10)';

  return (
    <View pointerEvents="none" style={styles.auroraWrap}>
      <LinearGradient
        colors={[`rgba(96,165,250,${intensity})`, bottom, bottom, bottom]}
        locations={[0, 0.34, 0.7, 1]}
        start={{ x: 0.12, y: 0 }}
        end={{ x: 0.88, y: 1 }}
        style={styles.aurora}
      />
    </View>
  );
}

export function ProgressBar({ step, total, palette }: { step: number; total: number; palette: OnboardPalette }) {
  return (
    <View style={styles.progressRow}>
      {Array.from({ length: total }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.progressSegment,
            { backgroundColor: index < step ? palette.accent : palette.track },
          ]}
        />
      ))}
    </View>
  );
}

export function OnboardingShell({
  children,
  footer,
  palette,
  step,
  total = 3,
  showProgress = true,
  onBack,
  skipLabel,
  onSkip,
}: {
  children: React.ReactNode;
  footer: React.ReactNode;
  palette: OnboardPalette;
  step?: number;
  total?: number;
  showProgress?: boolean;
  onBack?: () => void;
  skipLabel?: string;
  onSkip?: () => void;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.shell, { backgroundColor: palette.canvas }]}>
      <AuroraBackdrop palette={palette} />
      <View style={[styles.phoneFrame, { paddingTop: insets.top }]}>
        {(showProgress || onBack || onSkip) && (
          <View style={styles.topBar}>
            <View style={styles.topLeft}>
              {onBack ? (
                <Pressable onPress={onBack} style={styles.backButton} accessibilityLabel="返回">
                  <ChevronLeft size={22} color={palette.title} />
                </Pressable>
              ) : null}
            </View>
            {showProgress && step !== undefined ? (
              <ProgressBar step={step} total={total} palette={palette} />
            ) : (
              <View style={{ flex: 1 }} />
            )}
            <View style={styles.topRight}>
              {onSkip ? (
                <Pressable onPress={onSkip}>
                  <Text style={[styles.skipText, { color: palette.ghost }]}>{skipLabel ?? '跳过'}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          {children}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>{footer}</View>
      </View>
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  palette,
}: {
  label: string;
  onPress: () => void;
  palette: OnboardPalette;
}) {
  // Static style + android_ripple rather than the Pressable style-callback:
  // the callback form renders with no background under the New Architecture
  // here, which showed up as a white bar with invisible white label text.
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: 'rgba(255,255,255,0.18)' }}
      style={[
        styles.primaryButton,
        { backgroundColor: palette.accent, shadowColor: palette.accent },
      ]}>
      <Text style={styles.primaryLabel}>{label}</Text>
    </Pressable>
  );
}

export function GhostButton({ label, onPress, palette }: { label: string; onPress: () => void; palette: OnboardPalette }) {
  return (
    <Pressable onPress={onPress} style={styles.ghostButton}>
      <Text style={[styles.ghostLabel, { color: palette.ghost }]}>{label}</Text>
    </Pressable>
  );
}

export function StaggeredItem({
  index,
  children,
  offset = 70,
}: {
  index: number;
  children: React.ReactNode;
  offset?: number;
}) {
  return (
    <MotiView
      from={{ opacity: 0, translateY: 16 }}
      animate={{ opacity: 1, translateY: 0 }}
      transition={{ ...(MotionPresets.springSmooth as object), delay: 120 + index * offset } as never}>
      {children}
    </MotiView>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1 },
  auroraWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  aurora: { flex: 1 },
  phoneFrame: { flex: 1, width: '100%', maxWidth: 430, alignSelf: 'center' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 12,
  },
  topLeft: { width: 40 },
  topRight: { width: 40, alignItems: 'flex-end' },
  backButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  skipText: { fontSize: 14, fontWeight: '500' },
  progressRow: { flex: 1, flexDirection: 'row', gap: 6 },
  progressSegment: { flex: 1, height: 4, borderRadius: 2 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 24, paddingBottom: 24, gap: 20 },
  footer: { paddingHorizontal: 24, paddingTop: 12, gap: 14 },
  primaryButton: {
    height: 54,
    width: '100%',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 6,
  },
  primaryLabel: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  ghostButton: { height: 32, alignItems: 'center', justifyContent: 'center' },
  ghostLabel: { fontSize: 14, fontWeight: '500' },
});
