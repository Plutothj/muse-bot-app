import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Check, Clock, Play, ShieldAlert, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { queryKeys, refreshWorkflowSurfaces } from '@/src/api/queries';
import { writeSpace } from '@/src/db/spaceCache';
import { EMOTION_CUES } from '@/src/services/agentStatus';
import { persistMessage } from '@/src/services/messagePersistence';
import { showToast } from '@/src/services/toast';
import { humanizeToolLabel } from '@/src/services/toolLabels';
import {
  beginWorkflowRunRequest,
  finishWorkflowRunRequest,
  trackWorkflowRun,
  useWorkflowRunsStore,
} from '@/src/services/workflowRuns';
import { useMuseStore } from '@/src/store/useMuseStore';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import type { WorkflowRecord } from '@/src/types/muse';

type ToggleResponse = WorkflowRecord & {
  nextRunAt?: string;
  confirmationMessage?: {
    id: string;
    threadId: string;
    text: string;
    createdAt: string;
  };
};

/**
 * Proposal card for a user-authored automation.
 *
 * A minimal vertical node chain (trigger → steps → output) instead of a
 * node-graph editor. Enabling it is an explicit action: the workflow is created
 * disabled server-side, so nothing runs until this button is pressed.
 */
function Node({
  label,
  detail,
  requiresApproval,
  palette,
  last,
}: {
  label: string;
  detail?: string;
  requiresApproval?: boolean;
  palette: FlatColorScheme;
  last?: boolean;
}) {
  return (
    <View style={styles.nodeRow}>
      <View style={styles.railColumn}>
        <View style={[styles.nodeDot, { borderColor: palette.primary }]} />
        {!last ? <View style={[styles.railLine, { backgroundColor: palette.border }]} /> : null}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 10 }}>
        <View style={styles.nodeLabelRow}>
          <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '600', flex: 1 }}>
            {label}
          </Text>
          {requiresApproval ? (
            <View style={[styles.approvalTag, { backgroundColor: palette.warningSoft }]}>
              <ShieldAlert size={10} color={palette.warning} />
              <Text style={{ color: palette.warning, fontSize: 10 }}>需审批</Text>
            </View>
          ) : null}
        </View>
        {detail ? (
          <Text style={{ color: palette.textTertiary, fontSize: 11.5 }} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function WorkflowProposalCard({ workflow }: { workflow: WorkflowRecord }) {
  const palette = useFlatPalette();
  const queryClient = useQueryClient();
  const upsertWorkflow = useMuseStore((s) => s.upsertWorkflow);
  const liveWorkflow = useMuseStore((s) => s.workflows.find((item) => item.id === workflow.id));
  const [localEnabled, setLocalEnabled] = useState(workflow.enabled);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const sharedPending = useWorkflowRunsStore((state) => Boolean(state.starting[workflow.id] || state.pending[workflow.id]));

  const enabled = Boolean(liveWorkflow?.enabled ?? localEnabled);
  const isRunning = running || sharedPending || liveWorkflow?.lastRunStatus === 'running'
    || liveWorkflow?.lastRunStatus === 'waiting_approval';

  async function enable() {
    if (busy || enabled) return;
    setBusy(true);
    setErrorText(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const store = useMuseStore.getState();
      const threadId = store.activeThreadId || 'main';
      const updated = await apiFetch<ToggleResponse>(`/v1/workflows/${workflow.id}/toggle`, {
        method: 'POST',
        body: { enabled: true, threadId, notifyChat: true },
      });

      const mergedWorkflow: WorkflowRecord = {
        ...workflow,
        ...updated,
        enabled: true,
      };
      setLocalEnabled(true);
      upsertWorkflow(mergedWorkflow);

      // Persist the enabled state onto the proposal chat message and space cache
      // so cold starts and the Workflows screen both stay in sync immediately.
      useMuseStore.setState((state) => {
        const nextMessages = state.messages.map((message) => {
          if (message.kind !== 'workflow_proposal' || message.workflow?.id !== workflow.id) {
            return message;
          }
          const nextMessage = { ...message, workflow: mergedWorkflow };
          persistMessage(nextMessage);
          return nextMessage;
        });
        return { messages: nextMessages };
      });
      void writeSpace('workflows', useMuseStore.getState().workflows).catch(() => undefined);
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows });

      // Surface Muse's confirmation & proactive follow-up immediately in chat.
      const confirmation = updated.confirmationMessage;
      const fallbackText = `已为你启用「${mergedWorkflow.name}」（${mergedWorkflow.trigger.humanLabel}）。需要我现在先帮你试跑一次看看效果吗？`;
      const confirmId = confirmation?.id ?? `wf-enabled-${workflow.id}`;
      const alreadyExists = useMuseStore
        .getState()
        .messages.some((message) => message.id === confirmId);
      if (!alreadyExists) {
        useMuseStore.getState().addMessage({
          id: confirmId,
          threadId: confirmation?.threadId ?? threadId,
          role: 'agent',
          kind: 'text',
          content: confirmation?.text ?? fallbackText,
          createdAt: confirmation?.createdAt ?? new Date().toISOString(),
        });
      }
      useMuseStore.getState().pulseEmotion(EMOTION_CUES.satisfied, 1600);
      showToast(`已启用「${mergedWorkflow.name}」`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '启用失败，请稍后重试';
      console.warn('[workflow] enable failed', error);
      setErrorText(msg);
      showToast(msg);
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    if (isRunning || !enabled) return;
    if (!beginWorkflowRunRequest(workflow.id)) return;
    setRunning(true);
    setErrorText(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const result = await apiFetch<{ accepted: boolean; runId: string }>(`/v1/workflows/${workflow.id}/run`, {
        method: 'POST',
      });
      if (!result.accepted) throw new Error('服务器未接受试跑，请稍后重试');
      trackWorkflowRun({ workflowId: workflow.id, runId: result.runId ?? '', name: workflow.name });
      const threadId = useMuseStore.getState().activeThreadId || 'main';
      const surfaceLabel =
        workflow.outputSurface === 'feed'
          ? '「今日简报」'
          : workflow.outputSurface === 'artifact'
            ? '「个人资料库」'
            : '当前对话';
      useMuseStore.getState().addMessage({
        id: `wf-run-${workflow.id}-${Date.now()}`,
        threadId,
        role: 'agent',
        kind: 'text',
        content: `好的，已经开始后台试跑「${workflow.name}」，完成后结果会自动写入${surfaceLabel}。`,
        createdAt: new Date().toISOString(),
      });
      showToast(`已开始试跑「${workflow.name}」`);
      void refreshWorkflowSurfaces(queryClient);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '试跑启动失败，请稍后重试';
      setErrorText(msg);
      showToast(msg);
    } finally {
      finishWorkflowRunRequest(workflow.id);
      setRunning(false);
    }
  }

  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.primary }]}>
      <View style={styles.header}>
        <Sparkles size={15} color={palette.primary} />
        <Text style={{ color: palette.text, fontSize: 14.5, fontWeight: '700', flex: 1 }}>
          {workflow.name}
        </Text>
        <View style={[styles.triggerChip, { backgroundColor: palette.primarySoft }]}>
          <Clock size={11} color={palette.primary} />
          <Text style={{ color: palette.primary, fontSize: 10.5, fontWeight: '600' }}>
            {workflow.trigger.humanLabel}
          </Text>
        </View>
      </View>

      {workflow.description ? (
        <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 4 }}>
          {workflow.description}
        </Text>
      ) : null}

      <View style={styles.chain}>
        <Node label="触发条件" detail={workflow.trigger.humanLabel} palette={palette} />
        {workflow.steps.map((step, index) => (
          <Node
            key={step.stepId}
            label={`${index + 1}. ${step.label}`}
            detail={humanizeToolLabel(step.agentOrTool)}
            requiresApproval={step.requiresApproval}
            palette={palette}
          />
        ))}
        <Node
          label="输出"
          detail={
            workflow.outputSurface === 'feed'
              ? '写入今日简报'
              : workflow.outputSurface === 'artifact'
                ? '生成交互卡片'
                : '主对话主动提醒'
          }
          palette={palette}
          last
        />
      </View>

      {errorText ? (
        <Text style={{ color: palette.danger, fontSize: 11.5, marginTop: 8 }}>{errorText}</Text>
      ) : null}

      <View style={styles.actions}>
        {enabled ? (
          <>
            <View
              style={[
                styles.statusBadge,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}>
              <Check size={13} color={palette.success} />
              <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '600' }}>
                已启用
              </Text>
            </View>
            <Pressable
              disabled={isRunning}
              onPress={runNow}
              style={[
                styles.runNowButton,
                { backgroundColor: palette.primarySoft, opacity: isRunning ? 0.7 : 1 },
              ]}>
              <Play size={12} color={palette.primary} />
              <Text style={{ color: palette.primary, fontSize: 12.5, fontWeight: '700' }}>
                {running ? '启动中…' : isRunning ? '运行中…' : '立即试跑'}
              </Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            disabled={busy}
            onPress={enable}
            style={[
              styles.enableButton,
              { backgroundColor: palette.primary, opacity: busy ? 0.7 : 1 },
            ]}>
            <Text style={{ color: palette.bubbleUserText, fontSize: 13, fontWeight: '700' }}>
              {busy ? '启用中…' : '启用自动化'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 13 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  triggerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  chain: { marginTop: 12 },
  nodeRow: { flexDirection: 'row', gap: 9 },
  railColumn: { width: 12, alignItems: 'center' },
  nodeDot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2, marginTop: 3 },
  railLine: { width: 1.5, flex: 1, marginTop: 2 },
  nodeLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  approvalTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  enableButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    paddingVertical: 10,
  },
  statusBadge: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  runNowButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 11,
    paddingVertical: 10,
  },
});
