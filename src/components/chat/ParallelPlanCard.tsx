import * as Haptics from 'expo-haptics';
import { Check, ChevronDown, CircleAlert, Loader, Zap } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';
import type { ParallelPlanState, PlanTaskNode } from '@/src/types/muse';

/**
 * Compact parallel-plan card.
 *
 * The spec forbids stacking one big card per lane, so the default state is a
 * 44px pill ("并行推进 3 项任务 · 已完成 1/3"). Expanding reveals the lanes with
 * per-branch progress and status.
 */

const AGENT_BADGES: Record<PlanTaskNode['assignedAgent'], { label: string; tint: string }> = {
  research: { label: '研', tint: '#4C8DFF' },
  builder: { label: '建', tint: '#9B6BFF' },
  finance: { label: '财', tint: '#3BB273' },
  android: { label: '端', tint: '#FF8A3D' },
};

function statusIcon(task: PlanTaskNode, palette: FlatColorScheme) {
  switch (task.status) {
    case 'done':
      return <Check size={13} color={palette.success} />;
    case 'failed':
      return <CircleAlert size={13} color={palette.danger} />;
    case 'cancelled':
      return <CircleAlert size={13} color={palette.textTertiary} />;
    case 'waiting_approval':
      return <CircleAlert size={13} color={palette.warning} />;
    case 'running':
      return (
        <MotiView
          from={{ rotate: '0deg' }}
          animate={{ rotate: '360deg' }}
          transition={{ loop: true, type: 'timing', duration: 900 } as never}>
          <Loader size={13} color={palette.primary} />
        </MotiView>
      );
    default:
      return <View style={[styles.pendingDot, { backgroundColor: palette.textTertiary }]} />;
  }
}

function LaneRow({ task, palette }: { task: PlanTaskNode; palette: FlatColorScheme }) {
  const badge = AGENT_BADGES[task.assignedAgent] ?? AGENT_BADGES.research;
  return (
    <View style={styles.lane}>
      <View style={[styles.agentBadge, { backgroundColor: `${badge.tint}22` }]}>
        <Text style={{ color: badge.tint, fontSize: 11, fontWeight: '700' }}>{badge.label}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '600' }} numberOfLines={1}>
          {restorePII(task.title)}
        </Text>
        {task.progressText ? (
          <Text style={{ color: palette.textTertiary, fontSize: 11 }} numberOfLines={2}>
            {restorePII(task.progressText)}
          </Text>
        ) : null}
      </View>
      {statusIcon(task, palette)}
    </View>
  );
}

export function ParallelPlanCard({ plan }: { plan: ParallelPlanState }) {
  const palette = useFlatPalette();
  const [expanded, setExpanded] = useState(false);

  const done = plan.tasks.filter((task) => task.status === 'done').length;
  const failed = plan.tasks.filter((task) => task.status === 'failed').length;
  const running = plan.tasks.some((task) => task.status === 'running' || task.status === 'pending');
  const ratio = plan.tasks.length === 0 ? 0 : done / plan.tasks.length;

  async function cancelPlan() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // Fire-and-forget: the server broadcasts the cancellation update back.
    void apiFetch(`/v1/plans/${plan.planId}/cancel`, { method: 'POST' }).catch(() => undefined);
  }

  return (
    <View style={[styles.card, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setExpanded((value) => !value);
        }}
        style={styles.pill}>
        <View style={[styles.pulseDot, { backgroundColor: running ? palette.primary : palette.success }]} />
        <Zap size={13} color={palette.primary} />
        <Text style={{ color: palette.text, fontSize: 12.5, flex: 1 }} numberOfLines={1}>
          {running
            ? `并行推进 ${plan.tasks.length} 项任务 · 已完成 ${done}/${plan.tasks.length}`
            : failed > 0
              ? `并行任务结束 · ${done} 完成 / ${failed} 失败`
              : `并行任务完成 · ${done}/${plan.tasks.length}`}
        </Text>
        <View style={[styles.progressTrack, { backgroundColor: palette.surface }]}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${Math.round(ratio * 100)}%`,
                backgroundColor: failed > 0 ? palette.warning : palette.primary,
              },
            ]}
          />
        </View>
        <MotiView animate={{ rotate: expanded ? '180deg' : '0deg' }} transition={MotionPresets.springSmooth}>
          <ChevronDown size={14} color={palette.textTertiary} />
        </MotiView>
      </Pressable>

      <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 6 }} numberOfLines={2}>
        {restorePII(plan.goalSummary)}
      </Text>

      <AnimatePresence>
        {expanded ? (
          <MotiView
            from={{ opacity: 0, translateY: -6 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: -6 }}
            transition={MotionPresets.springSmooth}>
            <View style={styles.lanes}>
              {plan.tasks.map((task) => (
                <LaneRow key={task.taskId} task={task} palette={palette} />
              ))}
            </View>
            {running ? (
              <Pressable
                onPress={cancelPlan}
                style={[styles.cancelButton, { borderColor: palette.border }]}>
                <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>终止剩余任务</Text>
              </Pressable>
            ) : null}
          </MotiView>
        ) : null}
      </AnimatePresence>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 12 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  pulseDot: { width: 7, height: 7, borderRadius: 4 },
  progressTrack: { width: 46, height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },
  lanes: { gap: 8, marginTop: 10 },
  lane: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  agentBadge: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  pendingDot: { width: 7, height: 7, borderRadius: 4 },
  cancelButton: {
    alignSelf: 'flex-end',
    borderWidth: 1,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 10,
  },
});
