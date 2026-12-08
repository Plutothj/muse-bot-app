import { Canvas, Circle, Path } from '@shopify/react-native-skia';
import { Check, Clock, Plus } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';

function ProgressRing({ value, color, track, size = 44 }: { value: number; color: string; track: string; size?: number }) {
  const radius = (size - 6) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const end = -90 + (360 * value) / 100;
  const toPoint = (angle: number) => {
    const rad = (angle * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  };
  const startPoint = toPoint(-90);
  const endPoint = toPoint(end);
  const largeArc = value > 50 ? 1 : 0;
  const arc = `M ${startPoint.x} ${startPoint.y} A ${radius} ${radius} 0 ${largeArc} 1 ${endPoint.x} ${endPoint.y}`;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Canvas style={{ width: size, height: size, position: 'absolute' }}>
        <Circle cx={cx} cy={cy} r={radius} color={track} style="stroke" strokeWidth={4} />
        {value > 0 && <Path path={arc} color={color} style="stroke" strokeWidth={4} strokeCap="round" />}
      </Canvas>
      <Text style={{ color, fontSize: 10, fontWeight: '700' }}>{value}%</Text>
    </View>
  );
}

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
            <ProgressRing value={goal.progress} color={palette.accentPrimary} track={palette.bgSurfaceElevated} />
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
