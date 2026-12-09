import { Canvas, Circle, Path } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ChevronDown, Clock, Plus, Target } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';
import { MotionPresets } from '@/src/theme/motion';
import type { GoalItem } from '@/src/types/muse';

function ProgressRing({
  value,
  color,
  track,
  size = 44,
}: {
  value: number;
  color: string;
  track: string;
  size?: number;
}) {
  const radius = (size - 6) / 2;
  const cx = size / 2;
  const cy = size / 2;
  // A full circle needs two arcs, otherwise 100% collapses to a zero-length path.
  const end = -90 + (360 * Math.min(value, 99.99)) / 100;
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
  const artifacts = useMuseStore((s) => s.artifacts);
  const toggleGoalStep = useMuseStore((s) => s.toggleGoalStep);
  const addGoal = useMuseStore((s) => s.addGoal);
  const addMessage = useMuseStore((s) => s.addMessage);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);

  const [expandedId, setExpandedId] = useState<string | null>(null);

  function createGoal() {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const id = `goal-${Date.now()}`;
    const draft: GoalItem = {
      id,
      title: '新目标',
      progress: 0,
      status: 'active',
      steps: [
        { id: `${id}-s1`, text: '和 Muse 确认目标范围', done: false },
        { id: `${id}-s2`, text: '拆解下一步行动', done: false },
      ],
      linkedArtifactIds: [],
      linkedThreadId: 'main',
    };
    addGoal(draft);
    setExpandedId(id);
    // Persist to the cloud too. Writing only to the local store meant the next
    // useServerSpacesSync overwrote the new goal and it silently vanished.
    void apiFetch('/v1/goals', {
      method: 'POST',
      body: {
        id: draft.id,
        title: draft.title,
        progress: draft.progress,
        status: draft.status,
        steps: draft.steps.map((step) => ({ id: step.id, text: step.text, done: step.done })),
      },
    }).catch((error) => console.warn('[goals] create failed', error));
  }

  function discuss(goal: GoalItem) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    addMessage({
      id: `goal-${goal.id}-${Date.now()}`,
      threadId: 'main',
      role: 'user',
      kind: 'text',
      content: `我们来讨论一下目标「${goal.title}」，帮我看看下一步该怎么推进。`,
      createdAt: new Date().toISOString(),
      deliveryState: 'sent',
    });
    setActiveThread('main');
    router.navigate('/' as never);
  }

  function toggleStep(goalId: string, stepId: string) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleGoalStep(goalId, stepId);
    // Mirror the derived progress to the server so the ring survives a restart.
    const updated = useMuseStore.getState().goals.find((goal) => goal.id === goalId);
    if (updated) {
      void apiFetch(`/v1/goals/${goalId}`, {
        method: 'PATCH',
        body: {
          progress: updated.progress,
          steps: updated.steps.map((step) => ({ id: step.id, text: step.text, done: step.done })),
        },
      }).catch((error) => console.warn('[goals] step sync failed', error));
    }
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bgSubtle }]}
      contentContainerStyle={styles.content}>
      <DrawerPageHeader />
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.title, { color: palette.textPrimary }]}>目标</Text>
          <Text style={[styles.subtitle, { color: palette.textSecondary }]}>长期追踪与行动清单</Text>
        </View>
        <Pressable
          onPress={createGoal}
          style={[styles.addButton, { backgroundColor: palette.accentSoft }]}>
          <Plus size={20} color={palette.accentPrimary} />
        </Pressable>
      </View>

      {goals.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: palette.textSecondary }]}>
            还没有目标
          </Text>
          <Text style={[styles.emptyBody, { color: palette.textTertiary }]}>
            在对话里告诉 Muse 你想达成什么，它会帮你拆解追踪
          </Text>
        </View>
      ) : null}

      {goals.map((goal) => {
        const expanded = expandedId === goal.id;
        const linked = artifacts.filter((artifact) => goal.linkedArtifactIds.includes(artifact.id));
        return (
          <View
            key={goal.id}
            style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setExpandedId(expanded ? null : goal.id);
              }}
              style={styles.cardTop}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{goal.title}</Text>
                <View style={styles.metaRow}>
                  <Text
                    style={[
                      styles.status,
                      { color: goal.status === 'active' ? palette.statusRunning : palette.textTertiary },
                    ]}>
                    {goal.status === 'active'
                      ? '进行中'
                      : goal.status === 'needs_input'
                        ? '等待你确认'
                        : '已完成'}
                  </Text>
                  {goal.scheduleLabel ? (
                    <View style={styles.schedule}>
                      <Clock size={12} color={palette.textTertiary} />
                      <Text style={[styles.caption, { color: palette.textTertiary }]}>
                        {goal.scheduleLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
              <ProgressRing
                value={goal.progress}
                color={palette.accentPrimary}
                track={palette.bgSurfaceElevated}
              />
              <MotiView
                animate={{ rotate: expanded ? '180deg' : '0deg' }}
                transition={MotionPresets.springSnappy}>
                <ChevronDown size={16} color={palette.textTertiary} />
              </MotiView>
            </Pressable>

            <AnimatePresence>
              {expanded ? (
                <MotiView
                  key="body"
                  from={{ opacity: 0, translateY: -6 }}
                  animate={{ opacity: 1, translateY: 0 }}
                  exit={{ opacity: 0, translateY: -6 }}
                  transition={MotionPresets.springSmooth}>
                  <View style={[styles.progressTrack, { backgroundColor: palette.bgSurfaceElevated }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${goal.progress}%`, backgroundColor: palette.accentPrimary },
                      ]}
                    />
                  </View>

                  <View style={styles.steps}>
                    {goal.steps.map((step) => (
                      <StepRow
                        key={step.id}
                        label={step.text}
                        done={step.done}
                        palette={palette}
                        onPress={() => toggleStep(goal.id, step.id)}
                      />
                    ))}
                  </View>

                  {linked.length > 0 ? (
                    <View style={styles.linkedRow}>
                      {linked.map((artifact) => (
                        <Pressable
                          key={artifact.id}
                          onPress={() =>
                            router.push({
                              pathname: '/artifact/[id]',
                              params: { id: artifact.id },
                            } as never)
                          }
                          style={[styles.linkedChip, { backgroundColor: palette.accentSoft }]}>
                          <Text style={{ color: palette.accentPrimary, fontSize: 11.5 }}>
                            {artifact.title}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}

                  <Pressable
                    onPress={() => discuss(goal)}
                    style={[styles.discussButton, { borderColor: palette.borderStrong }]}>
                    <Target size={15} color={palette.accentPrimary} />
                    <Text style={{ color: palette.accentPrimary, fontSize: 13, fontWeight: '600' }}>
                      在对话中讨论
                    </Text>
                  </Pressable>
                </MotiView>
              ) : null}
            </AnimatePresence>
          </View>
        );
      })}
    </ScrollView>
  );
}

function StepRow({
  label,
  done,
  palette,
  onPress,
}: {
  label: string;
  done: boolean;
  palette: Palette;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.stepRow}>
      <View
        style={[
          styles.checkbox,
          {
            borderColor: done ? palette.accentPrimary : palette.borderStrong,
            backgroundColor: done ? palette.accentPrimary : 'transparent',
          },
        ]}>
        {done ? <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={[styles.stepText, { color: done ? palette.textTertiary : palette.textPrimary }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4 },
  addButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  emptyState: { alignItems: 'center', paddingVertical: 64, gap: 8, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptyBody: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginTop: Spacing.md },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { ...Typography.cardTitle },
  progressTrack: { height: 6, borderRadius: 3, marginTop: Spacing.md, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  status: { ...Typography.caption },
  schedule: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  caption: { ...Typography.caption },
  steps: { marginTop: Spacing.md, gap: 2 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: 6 },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { ...Typography.bodyChat, flex: 1 },
  linkedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: Spacing.md },
  linkedChip: { borderRadius: Radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  discussButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingVertical: 9,
    marginTop: Spacing.md,
  },
});
