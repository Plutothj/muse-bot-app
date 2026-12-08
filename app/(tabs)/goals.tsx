import { Check, Clock, Plus } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';

export default function GoalsScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const goals = useMuseStore((s) => s.goals);
  const toggleGoalStep = useMuseStore((s) => s.toggleGoalStep);

  return (
    <ScrollView style={[styles.container, { backgroundColor: palette.bgSubtle }]} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.title, { color: palette.textPrimary }]}>目标</Text>
          <Text style={[styles.subtitle, { color: palette.textSecondary }]}>长期追踪与行动清单</Text>
        </View>
        <View style={[styles.addButton, { backgroundColor: palette.accentSoft }]}>
          <Plus size={20} color={palette.accentPrimary} />
        </View>
      </View>

      {goals.map((goal) => (
        <View key={goal.id} style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{goal.title}</Text>
            <Text style={[styles.progress, { color: palette.accentPrimary }]}>{goal.progress}%</Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: palette.bgSurfaceElevated }]}>
            <View style={[styles.progressFill, { width: `${goal.progress}%`, backgroundColor: palette.accentPrimary }]} />
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.status, { color: goal.status === 'active' ? palette.statusRunning : palette.textTertiary }]}>
              {goal.status === 'active' ? '进行中' : goal.status === 'needs_input' ? '等待你确认' : '已完成'}
            </Text>
            {goal.scheduleLabel && (
              <View style={styles.schedule}>
                <Clock size={12} color={palette.textTertiary} />
                <Text style={[styles.caption, { color: palette.textTertiary }]}>{goal.scheduleLabel}</Text>
              </View>
            )}
          </View>
          <View style={styles.steps}>
            {goal.steps.map((step) => (
              <PressableStep
                key={step.id}
                label={step.text}
                done={step.done}
                palette={palette}
                onPress={() => toggleGoalStep(goal.id, step.id)}
              />
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

function PressableStep({ label, done, palette, onPress }: { label: string; done: boolean; palette: Palette; onPress: () => void }) {
  return (
    <View style={styles.stepRow}>
      <View
        style={[
          styles.checkbox,
          { borderColor: done ? palette.accentPrimary : palette.borderStrong, backgroundColor: done ? palette.accentPrimary : 'transparent' },
        ]}>
        {done && <Check size={12} color="#FFFFFF" />}
      </View>
      <Text style={[styles.stepText, { color: done ? palette.textTertiary : palette.textPrimary }]} onPress={onPress}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4 },
  addButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginTop: Spacing.md },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { ...Typography.cardTitle, flex: 1 },
  progress: { ...Typography.cardTitle },
  progressTrack: { height: 6, borderRadius: 3, marginTop: Spacing.sm, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Spacing.sm },
  status: { ...Typography.caption },
  schedule: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  caption: { ...Typography.caption },
  steps: { marginTop: Spacing.md },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: 4 },
  checkbox: { width: 18, height: 18, borderRadius: 6, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepText: { ...Typography.bodyChat },
});
