import { Stack } from 'expo-router';

/**
 * Settings uses the design system's own compact header (36px back button,
 * optional 16px title), so the native stack header is off for every screen.
 */
export default function SettingsLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
