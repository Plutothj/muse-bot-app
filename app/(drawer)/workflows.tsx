import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { queryKeys, refreshWorkflowSurfaces, useWorkflowsQuery } from '@/src/api/queries';
import { confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  SpecPage,
  SpecSwitch,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { writeSpace } from '@/src/db/spaceCache';
import { showToast } from '@/src/services/toast';
import { humanizeToolLabel } from '@/src/services/toolLabels';
import {
  beginWorkflowRunRequest,
  finishWorkflowRunRequest,
  trackWorkflowRun,
  useWorkflowRunsStore,
} from '@/src/services/workflowRuns';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Typography } from '@/src/theme/tokens';
import type { WorkflowRecord } from '@/src/types/muse';

/**
 * 自动化工作流 — live server list synchronized with `useMuseStore.workflows`.
 *
 * Previously this screen ignored `useMuseStore` and relied exclusively on a
 * stale React Query cache (`staleTime: 10_000`) that was never invalidated by
 * `WorkflowProposalCard`, so newly created/enabled workflows incremented the
 * drawer badge to 1 while this page rendered empty.
 */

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
    onError: (error, variables) => {
      setWorkflowEnabledLocal(variables.id, !variables.enabled);
      showToast(error instanceof Error ? error.message : '切换失败，请稍后重试');
    },
    onSettled: () => {
      void writeSpace('workflows', useMuseStore.getState().workflows).catch(() => undefined);
      void client.invalidateQueries({ queryKey: queryKeys.workflows });
    },
  });
}

function useRunWorkflow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const result = await apiFetch<{ accepted: boolean; runId: string }>(`/v1/workflows/${id}/run`, { method: 'POST' });
      if (!result.accepted) throw new Error('服务器未接受试跑，请稍后重试');
      const name = useMuseStore.getState().workflows.find((workflow) => workflow.id === id)?.name ?? '自动化流程';
      trackWorkflowRun({ workflowId: id, runId: result.runId ?? '', name });
      return result;
    },
    onSuccess: () => {
      showToast('已开始试跑自动化流程');
    },
    onError: (error) => {
      showToast(error instanceof Error ? error.message : '启动试跑失败');
    },
    onSettled: (_data, _error, id) => {
      finishWorkflowRunRequest(id);
      void refreshWorkflowSurfaces(client);
    },
  });
}

function useDeleteWorkflow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/workflows/${id}`, { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      useMuseStore.setState((state) => ({
        workflows: state.workflows.filter((item) => item.id !== id),
      }));
      void writeSpace('workflows', useMuseStore.getState().workflows).catch(() => undefined);
      void client.invalidateQueries({ queryKey: queryKeys.workflows });
      showToast('已删除自动化流程');
    },
    onError: (error) => {
      showToast(error instanceof Error ? error.message : '删除失败');
    },
  });
}

function lastRunLabel(workflow: WorkflowRecord): string {
  if (!workflow.lastRunAt) return '尚未运行';
  const date = new Date(workflow.lastRunAt);
  if (Number.isNaN(date.getTime())) return '尚未运行';
  const today = new Date().toDateString() === date.toDateString();
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return today ? `今天 ${time}` : `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`;
}

function nextRunLabel(workflow: WorkflowRecord): string | null {
  if (!workflow.enabled || workflow.trigger.type !== 'cron' || !workflow.nextRunAt) return null;
  const date = new Date(workflow.nextRunAt);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (date.toDateString() === now.toDateString()) return `今天 ${time}`;
  if (date.toDateString() === tomorrow.toDateString()) return `明天 ${time}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`;
}

function outputSurfaceLabel(surface: WorkflowRecord['outputSurface']): string {
  if (surface === 'feed') return '写入今日简报';
  if (surface === 'artifact') return '生成交互卡片';
  return '主对话主动提醒';
}

export default function WorkflowsScreen() {
  const palette = useSpecPalette();
  const storeWorkflows = useMuseStore((s) => s.workflows);
  const pendingRuns = useWorkflowRunsStore((state) => state.pending);
  const startingRuns = useWorkflowRunsStore((state) => state.starting);
  const { isLoading, error, refetch } = useWorkflowsQuery();
  const toggle = useToggleWorkflow();
  const run = useRunWorkflow();
  const remove = useDeleteWorkflow();
  const sheets = useSheetBus();
  const markSpaceSeen = useMuseStore((s) => s.markSpaceSeen);
  const focusedRef = useRef(false);

  // Always refresh from the server and mark workflows seen while user is viewing.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      markSpaceSeen('workflows', useMuseStore.getState().workflows.map((item) => item.id));
      void refetch();
      return () => {
        focusedRef.current = false;
      };
    }, [markSpaceSeen, refetch]),
  );

  useEffect(() => {
    if (focusedRef.current) {
      markSpaceSeen('workflows', storeWorkflows.map((item) => item.id));
    }
  }, [markSpaceSeen, storeWorkflows]);

  // One mirror owns this state: useServerSpacesSync. Reading the query cache
  // here as a second source hid socket updates and optimistic toggle changes.
  const workflows = storeWorkflows;

  function createWorkflow() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    useMuseStore.getState().requestSend({
      threadId: 'main',
      text: '我想新建一个自动化工作流，请帮我设计触发条件和执行步骤。',
    });
    useMuseStore.getState().setActiveThread('main');
    router.navigate('/' as never);
  }

  function runNow(workflow: WorkflowRecord) {
    if (run.isPending || workflow.lastRunStatus === 'running' || workflow.lastRunStatus === 'waiting_approval') return;
    if (!workflow.enabled) {
      showToast('请先开启右侧开关，再点击试跑');
      return;
    }
    if (!beginWorkflowRunRequest(workflow.id)) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    run.mutate(workflow.id);
    sheets.openActivity();
  }

  function confirmDelete(workflow: WorkflowRecord) {
    void confirmDialog({
      title: `删除「${workflow.name}」？`,
      message: '删除后将停止定时运行且无法恢复。',
      confirmLabel: '确认删除',
      destructive: true,
    }).then((confirmed) => {
      if (confirmed) remove.mutate(workflow.id);
    });
  }

  return (
    <SpecPage
      header={{ right: <TextButton label="新建" onPress={createWorkflow} style={{ paddingHorizontal: 8 }} /> }}
      title="自动化工作流"
      subtitle="后台定时或事件触发，涉及高风险动作仍会先征得你审批">
      {error ? (
        <View style={{ gap: 6, marginBottom: 12 }}>
          <Text style={[Typography.caption, { color: palette.statusWarning }]}>
            自动化流程刷新失败：{error.message}
          </Text>
          <TextButton label="重试" onPress={() => { void refetch(); }} />
        </View>
      ) : null}
      {isLoading && workflows.length === 0 ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>加载中…</Text>
      ) : workflows.length === 0 && !error ? (
        <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
          <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>还没有自动化流程</Text>
          <Text style={[Typography.caption, { color: palette.textTertiary, textAlign: 'center' }]}>
            试着说：「以后每天早上 8 点检查账单和天气，汇总到简报里。」
          </Text>
        </View>
      ) : (
        <View>
          {workflows.map((workflow, index) => (
            <View
              key={workflow.id}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                paddingVertical: 14,
                borderBottomWidth: index === workflows.length - 1 ? 0 : hairline,
                borderBottomColor: palette.borderSubtle,
              }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[Typography.rowTitle, { color: palette.textPrimary, fontWeight: '600' }]}>
                  {workflow.name}
                </Text>
                <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                  {workflow.trigger.humanLabel} · {outputSurfaceLabel(workflow.outputSurface)}
                  {nextRunLabel(workflow) ? ` · 下次：${nextRunLabel(workflow)}` : ''}
                </Text>
                {workflow.description ? (
                  <Text
                    style={[Typography.caption, { color: palette.textTertiary, marginTop: 3 }]}
                    numberOfLines={2}>
                    {workflow.description}
                  </Text>
                ) : null}
                {workflow.steps.length > 0 ? (
                  <Text
                    style={{ fontSize: 11.5, color: palette.textTertiary, marginTop: 4 }}
                    numberOfLines={1}>
                    步骤：{workflow.steps.map((s) => humanizeToolLabel(s.agentOrTool)).join(' → ')}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 8 }}>
                  <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                    上次：{lastRunLabel(workflow)}
                  </Text>
                  <TextButton
                    label={workflow.lastRunStatus === 'waiting_approval' ? '等待批准' : workflow.lastRunStatus === 'running' || pendingRuns[workflow.id] ? '运行中…' : startingRuns[workflow.id] || run.isPending && run.variables === workflow.id ? '启动中…' : '立即试跑'}
                    disabled={run.isPending || Boolean(startingRuns[workflow.id] || pendingRuns[workflow.id]) || workflow.lastRunStatus === 'running' || workflow.lastRunStatus === 'waiting_approval'}
                    onPress={() => runNow(workflow)}
                  />
                  <TextButton label="删除" tone="danger" onPress={() => confirmDelete(workflow)} />
                </View>
              </View>
              <SpecSwitch
                value={workflow.enabled}
                accessibilityLabel={`切换 ${workflow.name}`}
                onChange={(next) => toggle.mutate({ id: workflow.id, enabled: next })}
              />
            </View>
          ))}
        </View>
      )}
    </SpecPage>
  );
}
