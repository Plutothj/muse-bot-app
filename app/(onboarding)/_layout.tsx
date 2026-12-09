import { Stack } from 'expo-router';

import { useSpecPalette } from '@/src/components/ui/spec';

export default function OnboardingLayout() {
  const palette = useSpecPalette();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: palette.bgCanvas },
      }}
    />
  );
}
