import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { OnboardingShell } from '@/src/components/onboarding/OnboardingShell';
import {
  FieldInput,
  FieldLabel,
  PrimaryButton,
  Segmented,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { loadOnboarding, saveOnboarding, type ToneProfile } from '@/src/store/useOnboardingStore';

/**
 * 引导 2 · 人设语气 — the user's name and one tone, nothing else.
 */

const TONES: ReadonlyArray<{ key: ToneProfile; label: string }> = [
  { key: 'concise', label: '务实精简' },
  { key: 'warm', label: '温暖陪伴' },
  { key: 'minimal', label: '冷静专业' },
];

export default function PersonaScreen() {
  const palette = useSpecPalette();
  const initial = loadOnboarding();
  const [userName, setUserName] = useState(initial.userName);
  const [tone, setTone] = useState<ToneProfile>(
    initial.tone === 'humorous' ? 'warm' : initial.tone,
  );

  function next() {
    saveOnboarding({ userName: userName.trim(), tone });
    router.push('/(onboarding)/permissions' as never);
  }

  return (
    <OnboardingShell
      step={2}
      onBack={() => router.back()}
      footer={<PrimaryButton label="下一步" onPress={next} />}>
      <View style={{ gap: 6 }}>
        <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>怎么称呼你？</Text>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          随时可以在设置里调整语气与回复长度
        </Text>
      </View>

      <View>
        <FieldLabel>你的称呼</FieldLabel>
        <FieldInput
          value={userName}
          onChangeText={setUserName}
          placeholder="例如：田儿"
          autoCapitalize="none"
          returnKeyType="done"
        />
      </View>

      <View style={{ gap: 6 }}>
        <FieldLabel>沟通风格</FieldLabel>
        <Segmented items={TONES} value={tone} onChange={setTone} />
      </View>
    </OnboardingShell>
  );
}
