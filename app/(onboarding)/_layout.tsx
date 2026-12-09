import { Stack } from 'expo-router';

import { useOnboardTheme } from '@/src/components/onboarding/OnboardingShell';

export default function OnboardingLayout() {
  // The palette, not a literal: a hardcoded `#FFFFFF` flashed a white sheet
  // during the slide transition in dark mode, and the project bans raw
  // pure-white/black literals (tokens only).
  const palette = useOnboardTheme();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: palette.canvas },
      }}
    />
  );
}
