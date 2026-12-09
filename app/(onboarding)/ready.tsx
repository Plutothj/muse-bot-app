import { router } from 'expo-router';
import { MotiView } from 'moti';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  OnboardingShell,
  PrimaryButton,
  StaggeredItem,
  useOnboardTheme,
} from '@/src/components/onboarding/OnboardingShell';
import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import {
  generateProactivePreferences,
  generateSoulMarkdown,
  loadOnboarding,
  ORB_PRESETS,
  saveOnboarding,
} from '@/src/store/useOnboardingStore';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { MotionPresets } from '@/src/theme/motion';

const FIRST_TASKS = [
  { emoji: '📦', text: '帮我盯紧最近待取的快递与天气', prompt: '帮我盯紧最近待取的快递与天气' },
  { emoji: '💰', text: '建一个本月家庭开支追踪看板', prompt: '建一个本月家庭开支追踪看板' },
  { emoji: '☀️', text: '每天早 8 点给我发一份天气与日程简报', prompt: '每天早 8 点给我发一份天气与日程简报' },
];

export default function ReadyScreen() {
  const palette = useOnboardTheme();
  const state = loadOnboarding();
  const orb = ORB_PRESETS.find((preset) => preset.id === state.orbId) ?? ORB_PRESETS[0];
  const requestSend = useMuseStore((s) => s.requestSend);

  function enter(firstTask?: string) {
    const next = saveOnboarding({ hasCompletedOnboarding: true, firstTask });
    const soul = generateSoulMarkdown(next);
    const proactive = generateProactivePreferences(next);
    // Persisted locally; the backend can later pull these two documents.
    try {
      const mmkv = require('react-native-mmkv').createMMKV();
      mmkv.set('SOUL.md', soul);
      mmkv.set('PROACTIVE_PREFERENCES.md', proactive);
    } catch {
      // Non-fatal: onboarding still completes.
    }

    // Upload the two persona documents so the cloud agent uses them from the
    // first turn. Writing them to MMKV alone meant the prompt never saw them.
    // The memory API only whitelists USER.md / MEMORY.md / SOUL.md, so the
    // proactive preferences are appended to SOUL.md rather than rejected.
    void apiFetch('/v1/memory/files/SOUL.md', {
      method: 'PUT',
      body: { content: `${soul}

---

${proactive}` },
    }).catch((error) => console.warn('[onboarding] persona upload failed', error));

    if (firstTask) {
      // The chat screen owns the send path; queue it rather than writing a
      // local bubble that never reaches the model.
      requestSend({ threadId: 'main', text: firstTask });
    }
    router.replace('/' as never);
  }

  return (
    <OnboardingShell
      palette={palette}
      step={3}
      footer={<PrimaryButton label="进入对话" palette={palette} onPress={() => enter()} />}>
      <View style={styles.hero}>
        <MotiView
          from={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={MotionPresets.springBouncy}
          style={styles.orb}>
          <MuseBall size={72} emotion="33" color={orb.color} />
        </MotiView>
        <Text style={[styles.title, { color: palette.title }]}>你好，我是 {state.name}</Text>
        <Text style={[styles.subtitle, { color: palette.subtitle }]}>
          挑一件小事交给我，我们今天就开始。
        </Text>
      </View>

      <View style={styles.taskList}>
        {FIRST_TASKS.map((task, index) => (
          <StaggeredItem key={task.text} index={index}>
            <Pressable
              onPress={() => enter(task.prompt)}
              style={[styles.taskCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={styles.taskEmoji}>{task.emoji}</Text>
              <Text style={[styles.taskText, { color: palette.title }]}>{task.text}</Text>
            </Pressable>
          </StaggeredItem>
        ))}
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12, paddingTop: 28 },
  orb: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden' },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5, marginTop: 8 },
  subtitle: { fontSize: 14, color: '#5B6270' },
  taskList: { gap: 12, marginTop: 8 },
  taskCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 16 },
  taskEmoji: { fontSize: 20 },
  taskText: { fontSize: 14.5, fontWeight: '500', flex: 1 },
});
