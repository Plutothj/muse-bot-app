import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { MotiView } from 'moti';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  OnboardingShell,
  PrimaryButton,
  useOnboardTheme,
} from '@/src/components/onboarding/OnboardingShell';
import {
  loadOnboarding,
  NAME_SUGGESTIONS,
  ORB_PRESETS,
  saveOnboarding,
  TONE_OPTIONS,
  type ToneProfile,
} from '@/src/store/useOnboardingStore';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { MotionPresets } from '@/src/theme/motion';

function OrbPreview({ color, size = 88 }: { color: string; size?: number }) {
  return (
    <MotiView
      key={color}
      from={{ scale: 0.86 }}
      animate={{ scale: 1.04 }}
      transition={MotionPresets.springBouncy}>
      <MuseBall size={size} emotion="02" color={color} />
    </MotiView>
  );
}

export default function PersonaScreen() {
  const palette = useOnboardTheme();
  const initial = loadOnboarding();
  const [name, setName] = useState(initial.name);
  const [tone, setTone] = useState<ToneProfile>(initial.tone);
  const [orbId, setOrbId] = useState(initial.orbId);

  const orb = ORB_PRESETS.find((preset) => preset.id === orbId) ?? ORB_PRESETS[0];
  const toneOption = TONE_OPTIONS.find((option) => option.id === tone) ?? TONE_OPTIONS[0];

  useEffect(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [orbId]);

  function next() {
    saveOnboarding({ name: name.trim() || 'Muse', tone, orbId });
    router.push('/(onboarding)/permissions' as never);
  }

  return (
    <OnboardingShell
      palette={palette}
      step={1}
      onBack={() => router.back()}
      onSkip={() => {
        saveOnboarding({ hasCompletedOnboarding: true });
        router.replace('/' as never);
      }}
      footer={<PrimaryButton label="下一步" palette={palette} onPress={next} />}>
      <View style={styles.avatarBlock}>
        <OrbPreview color={orb.color} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
          {ORB_PRESETS.map((preset) => {
            const active = preset.id === orbId;
            return (
              <Pressable
                key={preset.id}
                onPress={() => setOrbId(preset.id)}
                style={[
                  styles.presetItem,
                  {
                    borderColor: active ? palette.accent : 'transparent',
                    backgroundColor: palette.surface,
                  },
                ]}>
                <View style={[styles.presetSwatch, { backgroundColor: preset.color }]} />
                <Text style={[styles.presetLabel, { color: palette.subtitle }]}>{preset.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: palette.title }]}>给它起个名字</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Muse"
          placeholderTextColor={palette.subtitle}
          style={[
            styles.nameInput,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              color: palette.title,
            },
          ]}
        />
        <View style={styles.suggestRow}>
          {NAME_SUGGESTIONS.map((suggestion) => (
            <Pressable
              key={suggestion}
              onPress={() => setName(suggestion)}
              style={[styles.suggestChip, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={{ color: palette.subtitle, fontSize: 13 }}>{suggestion}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: palette.title }]}>语气与性格</Text>
        <View style={styles.toneRow}>
          {TONE_OPTIONS.map((option) => {
            const active = option.id === tone;
            return (
              <Pressable
                key={option.id}
                onPress={() => setTone(option.id)}
                style={[
                  styles.toneChip,
                  {
                    backgroundColor: active ? palette.chipBg : palette.surface,
                    borderColor: active ? palette.chipBorder : palette.border,
                  },
                ]}>
                <Text
                  style={{
                    color: active ? palette.accent : palette.subtitle,
                    fontSize: 13,
                    fontWeight: active ? '600' : '400',
                  }}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <MotiView
          key={toneOption.id}
          from={{ opacity: 0, translateY: 8, scale: 0.98 }}
          animate={{ opacity: 1, translateY: 0, scale: 1 }}
          transition={MotionPresets.springSmooth}
          style={[styles.previewBubble, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.subtitle, fontSize: 13.5, lineHeight: 20 }}>
            {toneOption.preview}
          </Text>
        </MotiView>
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  avatarBlock: { alignItems: 'center', gap: 16, paddingTop: 12 },
  orbLayer: { position: 'absolute', top: -10, left: -10, width: 70, height: 70, opacity: 0.92 },
  orbLayerBottom: { position: 'absolute', bottom: -16, right: -14, width: 66, height: 66, opacity: 0.85 },
  orbGloss: { position: 'absolute', top: 8, left: 14, width: 30, height: 20, backgroundColor: 'rgba(255,255,255,0.4)', transform: [{ rotate: '-18deg' }] },
  presetRow: { gap: 10, paddingVertical: 4 },
  presetItem: { alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10 },
  presetSwatch: { width: 30, height: 30, borderRadius: 15, overflow: 'hidden' },
  presetLabel: { fontSize: 11 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  nameInput: { height: 54, borderRadius: 16, borderWidth: 1, paddingHorizontal: 18, fontSize: 20, fontWeight: '600' },
  suggestRow: { flexDirection: 'row', gap: 8 },
  suggestChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 7 },
  toneRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  toneChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  previewBubble: { borderRadius: 16, borderWidth: 1, padding: 14 },
});
