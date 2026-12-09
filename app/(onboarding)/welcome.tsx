import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { MuseBall } from '@/src/components/museBall/MuseBall';
import { OnboardingShell } from '@/src/components/onboarding/OnboardingShell';
import { PrimaryButton, Typography, useSpecPalette } from '@/src/components/ui/spec';

/**
 * 引导 1 · 欢迎 — one orb, one line of positioning and one button.
 */
export default function WelcomeScreen() {
  const palette = useSpecPalette();

  return (
    <OnboardingShell
      step={1}
      scroll={false}
      footer={<PrimaryButton label="开始设置" onPress={() => router.push('/(onboarding)/persona' as never)} />}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingHorizontal: 12 }}>
        <MuseBall size={124} emotion="02" interactive={false} />
        <Text
          style={{
            fontSize: 30,
            lineHeight: 34,
            fontWeight: '700',
            letterSpacing: -0.9,
            color: palette.textPrimary,
            textAlign: 'center',
          }}>
          把琐事交给 Muse
        </Text>
        <Text
          style={[
            Typography.bodyChat,
            { color: palette.textSecondary, textAlign: 'center', maxWidth: 260 },
          ]}>
          只属于你的 Android 个人助理，连得上日程、路况与设备，也守得住你的隐私边界。
        </Text>
      </View>
    </OnboardingShell>
  );
}
