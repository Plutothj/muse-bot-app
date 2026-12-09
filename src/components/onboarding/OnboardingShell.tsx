import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { ScrollView, Text, View } from 'react-native';

import { IconButton, useSpecPalette } from '@/src/components/ui/spec';

/**
 * Onboarding frame — one 6px progress bar with `step/4`, a 36px back button,
 * and a single primary action pinned to the bottom.
 */
export function OnboardingShell({
  children,
  footer,
  step,
  total = 4,
  onBack,
  scroll = true,
}: {
  children: React.ReactNode;
  footer: React.ReactNode;
  step: number;
  total?: number;
  onBack?: () => void;
  scroll?: boolean;
}) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
      <View
        style={{
          paddingTop: insets.top + 12,
          paddingHorizontal: 18,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}>
        {onBack ? (
          <IconButton onPress={onBack} accessibilityLabel="上一步">
            <ChevronLeft size={20} color={palette.textPrimary} />
          </IconButton>
        ) : (
          <View style={{ width: 36, height: 36 }} />
        )}
        <View
          style={{
            flex: 1,
            height: 6,
            borderRadius: 99,
            backgroundColor: palette.bgSurfaceElevated,
            overflow: 'hidden',
          }}>
          <View
            style={{
              width: `${Math.min(100, (step / total) * 100)}%`,
              height: '100%',
              borderRadius: 99,
              backgroundColor: palette.accentPrimary,
            }}
          />
        </View>
        <Text style={{ width: 32, textAlign: 'right', fontSize: 13, color: palette.textTertiary }}>
          {step}/{total}
        </Text>
      </View>

      {scroll ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 18,
            paddingTop: 12,
            paddingBottom: 24,
            gap: 18,
          }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 24, gap: 18 }}>
          {children}
        </View>
      )}

      <View
        style={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 16),
        }}>
        {footer}
      </View>
    </View>
  );
}
