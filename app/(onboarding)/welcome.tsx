import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ShieldCheck, Smartphone, Sparkles, type LucideIcon } from 'lucide-react-native';
import { MotiView } from 'moti';
import { Platform, StyleSheet, Text, View } from 'react-native';

import {
  GhostButton,
  OnboardingShell,
  PrimaryButton,
  StaggeredItem,
  useOnboardTheme,
} from '@/src/components/onboarding/OnboardingShell';
import { saveOnboarding } from '@/src/store/useOnboardingStore';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { MotionPresets } from '@/src/theme/motion';

/**
 * Line icons rather than emoji: emoji render with each platform's own palette
 * and break the restrained, single-hue brand look.
 */
const VALUES: Array<{
  Icon: LucideIcon;
  text: string;
  iconBg: { light: string; dark: string };
  iconColor: { light: string; dark: string };
}> = [
  {
    Icon: Sparkles,
    text: '主动感知生活 · 不必事事追问',
    iconBg: { light: '#EBF3FF', dark: 'rgba(59,130,246,0.18)' },
    iconColor: { light: '#0064E0', dark: '#60A5FA' },
  },
  {
    Icon: ShieldCheck,
    text: '发消息改日程前 · 必须由你批准',
    iconBg: { light: '#ECFDF5', dark: 'rgba(16,185,129,0.16)' },
    iconColor: { light: '#059669', dark: '#34D399' },
  },
  {
    Icon: Smartphone,
    text: '安卓原生协同 · 真正替你动手',
    iconBg: { light: '#F3E8FF', dark: 'rgba(168,85,247,0.16)' },
    iconColor: { light: '#9333EA', dark: '#C084FC' },
  },
];

function MuseOrb({ size = 104 }: { size?: number }) {
  return (
    <MotiView
      from={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={MotionPresets.springBouncy}>
      <MuseBall size={size} emotion="02" />
    </MotiView>
  );
}

export default function WelcomeScreen() {
  const palette = useOnboardTheme();

  function skipToChat() {
    saveOnboarding({ hasCompletedOnboarding: true });
    router.replace('/' as never);
  }

  return (
    <OnboardingShell
      palette={palette}
      showProgress={false}
      footer={
        <>
          <PrimaryButton
            label="开始定制我的助理  →"
            palette={palette}
            onPress={() => router.push('/(onboarding)/persona' as never)}
          />
          <GhostButton label="先直接聊聊" palette={palette} onPress={skipToChat} />
        </>
      }>
      <View style={styles.hero}>
        <MuseOrb />
        <MotiView
          from={{ opacity: 0, translateY: 16 }}
          animate={{ opacity: 1, translateY: 0 }}
          transition={{ ...(MotionPresets.springSmooth as object), delay: 120 } as never}>
          <Text style={[styles.title, { color: palette.title }]}>你好，我是你的专属助理</Text>
          <Text style={[styles.subtitle, { color: palette.subtitle }]}>
            记下你的目标、替你跑腿办事，重要决定永远等你点头。
          </Text>
        </MotiView>
      </View>

      <View style={styles.valueList}>
        {VALUES.map(({ Icon, text, iconBg, iconColor }, index) => {
          const isDark = palette.canvas === '#0B0C0F';
          return (
            <StaggeredItem key={text} index={index}>
              {/*
                Frosted brand glass without BlurView: on Android the native
                blur is a no-op unless blurMethod is set, and its fallback
                renders a flat white rectangle behind the text. A translucent
                gradient plus a hairline border reads as glass on both platforms.
              */}
              <View
                style={[
                  styles.glassShell,
                  { borderColor: palette.glassBorder, shadowColor: palette.accent },
                ]}>
                <LinearGradient
                  colors={
                    palette.glassGradient as unknown as readonly [string, string, ...string[]]
                  }
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                {/* Top-edge sheen, the detail that sells the material. */}
                <View style={[styles.glassSheen, { backgroundColor: palette.glassSheen }]} />
                <View
                  style={[styles.glassIcon, { backgroundColor: isDark ? iconBg.dark : iconBg.light }]}>
                  <Icon size={18} color={isDark ? iconColor.dark : iconColor.light} strokeWidth={1.85} />
                </View>
                <Text style={[styles.valueText, { color: palette.title }]}>{text}</Text>
                <View style={[styles.glassDot, { backgroundColor: palette.accent }]} />
              </View>
            </StaggeredItem>
          );
        })}
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: 40, gap: 28 },
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center' },
  subtitle: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10, maxWidth: 300 },
  valueList: { gap: 12, marginTop: 8 },
  glassShell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 15,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    // No `elevation` here: Android needs an opaque background to draw the
    // shadow and otherwise paints a white patch behind the card content.
  },
  glassSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    opacity: Platform.OS === 'android' ? 0.9 : 1,
  },
  glassIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueText: {
    fontSize: 14,
    fontWeight: '500',
    flex: 1,
    // Android renders a white patch behind <Text> inside a translucent
    // container unless the background is explicitly transparent.
    backgroundColor: 'transparent',
  },
  glassDot: { width: 5, height: 5, borderRadius: 3, opacity: 0.5 },
});
