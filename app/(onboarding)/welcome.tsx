import { router } from 'expo-router';
import { MotiView } from 'moti';
import { StyleSheet, Text, View } from 'react-native';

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

const VALUES = [
  { emoji: '✨', text: '主动感知生活 · 不必事事追问' },
  { emoji: '🛡️', text: '发消息改日程前 · 必须由你批准' },
  { emoji: '📱', text: '安卓原生协同 · 真正替你动手' },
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
        {VALUES.map((item, index) => (
          <StaggeredItem key={item.text} index={index}>
            <View style={[styles.valueCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={styles.valueEmoji}>{item.emoji}</Text>
              <Text style={[styles.valueText, { color: palette.title }]}>{item.text}</Text>
            </View>
          </StaggeredItem>
        ))}
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: 40, gap: 28 },
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center' },
  subtitle: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10, maxWidth: 300 },
  valueList: { gap: 12, marginTop: 8 },
  valueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  valueEmoji: { fontSize: 18 },
  valueText: { fontSize: 14, fontWeight: '500', flex: 1 },
});
