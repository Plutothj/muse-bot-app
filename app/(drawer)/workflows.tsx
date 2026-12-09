import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  SpecPage,
  SpecSwitch,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Typography } from '@/src/theme/tokens';
import type { WorkflowRecord } from '@/src/types/muse';

/**
 * 自动化工作流 — a flat list: name, trigger, last run, switch.
 *
 * 立即试跑 starts the run and opens the activity console, which is where the
 * steps and their live status belong. No nested expandable cards.
 */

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

function lastRunLabel(workflow: WorkflowRecord): string {
  if (!workflow.lastRunAt) return '尚未运行';
  const date = new Date(workflow.lastRunAt);
  if (Number.isNaN(date.getTime())) return '尚未运行';
  const today = new Date().toDateString() === date.toDateString();
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return today ? `今天 ${time}` : `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`;
}

export default function WorkflowsScreen() {
  const palette = useSpecPalette();
  const { data: workflows = [], isLoading } = useWorkflows();
  const toggle = useToggleWorkflow();
  const run = useRunWorkflow();
  const sheets = useSheetBus();

  function createWorkflow() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    useMuseStore.getState().requestSend({
      threadId: 'main',
      text: '帮我创建一个自动化工作流：',
    });
    useMuseStore.getState().setActiveThread('main');
    router.navigate('/' as never);
  }

  function runNow(workflow: WorkflowRecord) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    run.mutate(workflow.id);
    sheets.openActivity();
  }

  return (
    <SpecPage
      header={{ right: <TextButton label="新建" onPress={createWorkflow} style={{ paddingHorizontal: 8 }} /> }}
      title="自动化工作流"
      subtitle="后台定时或事件触发，涉及高风险动作仍会先征得你审批">
      {isLoading ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>加载中…</Text>
      ) : workflows.length === 0 ? (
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
                  {workflow.trigger.humanLabel}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 8 }}>
                  <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                    上次：{lastRunLabel(workflow)}
                  </Text>
                  <TextButton label="立即试跑" onPress={() => runNow(workflow)} />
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
