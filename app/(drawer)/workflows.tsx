import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { ChevronDown, Play, Plus, Zap } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';
import { MotionPresets } from '@/src/theme/motion';
import type { WorkflowRecord } from '@/src/types/muse';

/**
 * Automations management.
 *
 * Lists every user workflow with a native switch, last-run status, and a
 * "run now" action; expanding shows the step chain and the recent run log.
 */

type WorkflowRun = {
  id: string;
  status: string;
  logs: Array<{ at: string; stepId?: string; message: string; level: 'info' | 'error' }>;
  startedAt: string;
  finishedAt?: string;
};

const STATUS_COLOR: Record<string, keyof Palette> = {
  success: 'statusRunning',
  failed: 'statusDanger',
  running: 'statusRunning',
  waiting_approval: 'statusWarning',
};

function useWorkflows() {
  return useQuery({
    queryKey: ['workflows'],
    queryFn: async () => {
      const data = await apiFetch<{ items?: WorkflowRecord[] }>('/v1/workflows');
      return data.items ?? [];
    },
    retry: 1,
    staleTime: 10_000,
  });
}

function useToggleWorkflow() {
  const client = useQueryClient();
  const setWorkflowEnabledLocal = useMuseStore((s) => s.setWorkflowEnabledLocal);
  return useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) =>
      apiFetch<WorkflowRecord>(`/v1/workflows/${input.id}/toggle`, {
        method: 'POST',
        body: { enabled: input.enabled },
      }),
    onMutate: ({ id, enabled }) => setWorkflowEnabledLocal(id, enabled),
    onSettled: () => client.invalidateQueries({ queryKey: ['workflows'] }),
  });
}

function useRunWorkflow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ accepted: boolean }>(`/v1/workflows/${id}/run`, { method: 'POST' }),
    onSettled: () => {
      // Runs stream their progress over the socket; refresh the list shortly.
      setTimeout(() => client.invalidateQueries({ queryKey: ['workflows'] }), 1500);
    },
  });
}

function RunLog({ workflowId }: { workflowId: string }) {
  const palette = Colors[useColorScheme()];
  const { data } = useQuery({
    queryKey: ['workflow-runs', workflowId],
    queryFn: async () => {
      const payload = await apiFetch<{ runs?: WorkflowRun[] }>(`/v1/workflows/${workflowId}/runs`);
      return payload.runs ?? [];
    },
    staleTime: 5_000,
  });

  if (!data || data.length === 0) {
    return (
      <Text style={[styles.caption, { color: palette.textTertiary, marginTop: Spacing.sm }]}>
        还没有运行记录
      </Text>
    );
  }

  return (
    <View style={{ marginTop: Spacing.sm, gap: 6 }}>
      {data.slice(0, 5).map((run) => (
        <View key={run.id} style={{ gap: 2 }}>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {new Date(run.startedAt).toLocaleString()} · {run.status}
          </Text>
          {run.logs.slice(-2).map((log, index) => (
            <Text
              key={`${run.id}-${index}`}
              numberOfLines={2}
              style={[
                styles.logLine,
                { color: log.level === 'error' ? palette.statusDanger : palette.textTertiary },
              ]}>
              {log.stepId ? `[${log.stepId}] ` : ''}
              {log.message}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

export default function WorkflowsScreen() {
  const palette = Colors[useColorScheme()];
  const { data: workflows = [], isLoading } = useWorkflows();
  const toggle = useToggleWorkflow();
  const run = useRunWorkflow();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bgSubtle }]}
      contentContainerStyle={styles.content}>
      <DrawerPageHeader />
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.title, { color: palette.textPrimary }]}>自动化</Text>
          <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
            定时与场景触发的个人流程
          </Text>
        </View>
        <View style={[styles.hintChip, { backgroundColor: palette.accentSoft }]}>
          <Plus size={12} color={palette.accentPrimary} />
          <Text style={{ color: palette.accentPrimary, fontSize: 11 }}>在对话中创建</Text>
        </View>
      </View>

      {isLoading ? (
        <Text style={[styles.caption, { color: palette.textTertiary, marginTop: Spacing.md }]}>
          加载中…
        </Text>
      ) : workflows.length === 0 ? (
        <View
          style={[styles.emptyCard, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
          <Zap size={18} color={palette.accentPrimary} />
          <Text style={{ color: palette.textSecondary, fontSize: 13, textAlign: 'center' }}>
            还没有自动化流程。试着在对话里说：“以后每天早上 8 点检查账单和天气，汇总到简报里。”
          </Text>
        </View>
      ) : (
        workflows.map((workflow) => {
          const expanded = expandedId === workflow.id;
          const statusColor = STATUS_COLOR[workflow.lastRunStatus ?? ''] ?? null;
          return (
            <View
              key={workflow.id}
              style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setExpandedId(expanded ? null : workflow.id);
                }}
                style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{workflow.name}</Text>
                  <View style={styles.metaRow}>
                    <View style={[styles.triggerTag, { backgroundColor: palette.accentSoft }]}>
                      <Text style={{ color: palette.accentPrimary, fontSize: 10.5 }}>
                        {workflow.trigger.humanLabel}
                      </Text>
                    </View>
                    {workflow.lastRunStatus ? (
                      <Text
                        style={[styles.caption, { color: statusColor ? palette[statusColor] : palette.textTertiary }]}>
                        {workflow.lastRunStatus}
                      </Text>
                    ) : null}
                  </View>
                </View>
                <Switch
                  value={workflow.enabled}
                  onValueChange={(next) => {
                    Haptics.selectionAsync();
                    toggle.mutate({ id: workflow.id, enabled: next });
                  }}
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
                    from={{ opacity: 0, translateY: -6 }}
                    animate={{ opacity: 1, translateY: 0 }}
                    exit={{ opacity: 0, translateY: -6 }}
                    transition={MotionPresets.springSmooth}>
                    <View style={styles.steps}>
                      {workflow.steps.map((step, index) => (
                        <View key={step.stepId} style={styles.stepRow}>
                          <View style={[styles.stepIndex, { backgroundColor: palette.accentSoft }]}>
                            <Text style={{ color: palette.accentPrimary, fontSize: 10.5 }}>
                              {index + 1}
                            </Text>
                          </View>
                          <Text style={[styles.stepText, { color: palette.textPrimary }]}>
                            {step.label}
                          </Text>
                          {step.requiresApproval ? (
                            <Text style={{ color: palette.statusWarning, fontSize: 10.5 }}>需审批</Text>
                          ) : null}
                        </View>
                      ))}
                    </View>

                    <View style={styles.actionRow}>
                      <Pressable
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          run.mutate(workflow.id);
                        }}
                        style={[styles.runButton, { borderColor: palette.borderStrong }]}>
                        <Play size={12} color={palette.accentPrimary} />
                        <Text style={{ color: palette.accentPrimary, fontSize: 12 }}>立即试跑</Text>
                      </Pressable>
                      <Text style={[styles.caption, { color: palette.textTertiary }]}>
                        {workflow.lastRunAt
                          ? `上次 ${new Date(workflow.lastRunAt).toLocaleString()}`
                          : '尚未运行'}
                      </Text>
                    </View>

                    <RunLog workflowId={workflow.id} />
                  </MotiView>
                ) : null}
              </AnimatePresence>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4 },
  hintChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: Radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.lg,
    marginTop: Spacing.md,
    alignItems: 'center',
    gap: 10,
  },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginTop: Spacing.md },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { ...Typography.cardTitle },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 },
  triggerTag: { borderRadius: Radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  caption: { ...Typography.caption },
  steps: { marginTop: Spacing.md, gap: 6 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepIndex: { width: 18, height: 18, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  stepText: { ...Typography.bodyChat, flex: 1, fontSize: 13.5 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: Spacing.md },
  runButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  logLine: { fontSize: 11, lineHeight: 15 },
});
