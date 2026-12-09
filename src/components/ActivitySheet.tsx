import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { forwardRef, useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { syncPendingApprovalsFromServer } from '@/src/services/context/resolveCloudApproval';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import {
  Segmented,
  StatusDot,
  TextButton,
  Typography,
  hairline,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';

type Tab = 'activity' | 'permissions';

type AuditEntry = {
  id: string;
  actionType: string;
  summary: string;
  isReversible: boolean;
  rollbackStatus: 'none' | 'rolled_back' | 'expired';
  createdAt: string;
};

/** Shape returned by GET /v1/runs (see services/runRegistry.ts). */
type ActiveRun = {
  runId: string;
  threadId: string;
  tier: string;
  label?: string;
  tokensUsed: number;
  maxTokens: number;
  startedAt: number;
  elapsedMs: number;
};

/**
 * 活动控制台 — running runs, the reversible audit trail, and standing grants.
 *
 * One sheet, two tabs, hairline rows: the same vocabulary as the pages, so the
 * console never looks like a second app.
 */
export const ActivitySheet = forwardRef<BottomSheetModal>(function ActivitySheet(_props, ref) {
  const palette = useSpecPalette();
  const [tab, setTab] = useState<Tab>('activity');
  const [revoking, setRevoking] = useState<string | null>(null);
  const client = useQueryClient();
  const messages = useMuseStore((s) => s.messages);
  const setApprovalStatus = useMuseStore((s) => s.setApprovalStatus);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const pendingApprovals = messages.filter(
    (m) => m.kind === 'approval_request' && m.approval?.status === 'pending',
  );

  useEffect(() => {
    void syncPendingApprovalsFromServer();
  }, [tab]);

  const { data: permissions = [] } = useQuery({
    queryKey: ['standing-permissions'],
    queryFn: async () => {
      const payload = await apiFetch<{
        permissions?: Array<{ id: string; service: string; scope: string; duration: string; title: string }>;
      }>('/v1/permissions');
      return payload.permissions ?? [];
    },
    enabled: tab === 'permissions',
    staleTime: 20_000,
    retry: 1,
  });

  const revoke = useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/permissions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void client.invalidateQueries({ queryKey: ['standing-permissions'] });
    },
    onError: (error) => {
      Alert.alert('无法撤销', error instanceof Error ? error.message : '请稍后再试');
    },
  });

  const { data: runs = [] } = useQuery({
    queryKey: ['active-runs'],
    queryFn: async () => {
      const payload = await apiFetch<{ runs?: ActiveRun[] }>('/v1/runs');
      return payload.runs ?? [];
    },
    enabled: tab === 'activity',
    refetchInterval: 4000,
    staleTime: 2000,
    retry: 1,
  });

  const stopRun = useMutation({
    mutationFn: (runId: string) =>
      apiFetch<{ aborted: boolean }>(`/v1/runs/${runId}/abort`, { method: 'POST' }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      void client.invalidateQueries({ queryKey: ['active-runs'] });
    },
    onError: (error) => {
      Alert.alert('无法终止', error instanceof Error ? error.message : '请稍后再试');
    },
  });

  const audit =
    useQuery({
      queryKey: ['audit-log'],
      queryFn: async () => {
        const payload = await apiFetch<{ items?: AuditEntry[] }>('/v1/audit/logs?limit=30');
        return payload.items ?? [];
      },
      enabled: tab === 'activity',
      staleTime: 10_000,
      retry: 1,
    }).data ?? [];

  const rollback = useMutation({
    mutationFn: (id: string) => apiFetch<{ message?: string }>(`/v1/audit/${id}/rollback`, { method: 'POST' }),
    onSuccess: (result) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // Native toast, not an alert: undoing is a success path the user already
      // expects, and a modal here interrupts the flow it just fixed.
      showToast(result.message ?? '操作已回滚');
      void client.invalidateQueries({ queryKey: ['audit-log'] });
    },
    onError: (error) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('无法撤销', error instanceof Error ? error.message : '请稍后再试');
    },
  });

  function stopAll() {
    if (runs.length === 0) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    runs.forEach((run) => stopRun.mutate(run.runId));
  }

  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={['66%', '92%']}
      enableDynamicSizing={false}
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.44} pressBehavior="close" />
      )}
      backgroundStyle={sheetBackground(palette)}
      handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}>
      <BottomSheetScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 28 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>活动控制台</Text>
          <TextButton label="全部停止" tone="danger" onPress={stopAll} />
        </View>

        <View style={{ marginTop: 12, marginBottom: 6 }}>
          <Segmented
            items={[
              { key: 'activity', label: '活动记录' },
              { key: 'permissions', label: '已授权限' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>

        {tab === 'activity' ? (
          <View>
            {pendingApprovals.length > 0 ? (
              <View style={{ marginTop: 8, marginBottom: 12 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: palette.statusWarning,
                    marginBottom: 4,
                  }}>
                  待你批准（{pendingApprovals.length}）
                </Text>
                {pendingApprovals.map((msg) => {
                  const approval = msg.approval!;
                  const highRisk =
                    approval.riskLevel === 'high' || String(approval.actionType) === 'payment';
                  return (
                    <View
                      key={approval.approvalId}
                      style={{
                        paddingVertical: 12,
                        borderBottomWidth: hairline,
                        borderBottomColor: palette.borderSubtle,
                        gap: 6,
                      }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <StatusDot tone={highRisk ? 'warn' : 'accent'} />
                        <Text
                          style={{
                            flex: 1,
                            fontSize: 14.5,
                            fontWeight: '600',
                            color: palette.textPrimary,
                          }}
                          numberOfLines={1}>
                          {restorePII(approval.title)}
                        </Text>
                        <Text style={[Typography.caption, { color: highRisk ? palette.statusWarning : palette.textTertiary }]}>
                          {highRisk ? '高风险' : '需审批'}
                        </Text>
                      </View>
                      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                        {restorePII(approval.serviceName)}
                        {approval.details[0]
                          ? ` · ${restorePII(approval.details[0].label)}：${restorePII(approval.details[0].value)}`
                          : ''}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 2 }}>
                        <TextButton
                          label="拒绝"
                          tone="danger"
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                            setApprovalStatus(approval.approvalId, 'rejected');
                          }}
                        />
                        {highRisk ? (
                          <Pressable
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              setActiveThread(msg.threadId);
                              if (ref && typeof ref !== 'function') ref.current?.dismiss();
                              router.push('/' as never);
                            }}>
                            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.statusWarning }}>
                              去对话核对详情
                            </Text>
                          </Pressable>
                        ) : (
                          <TextButton
                            label="批准执行"
                            tone="accent"
                            onPress={() => {
                              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                              setApprovalStatus(approval.approvalId, 'approved');
                            }}
                          />
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {runs.length === 0 ? (
              <Text style={{ fontSize: 13, color: palette.textTertiary, paddingVertical: 16 }}>
                当前没有运行中的任务
              </Text>
            ) : (
              runs.map((run) => (
                <View
                  key={run.runId}
                  style={{ paddingVertical: 12, borderBottomWidth: hairline, borderBottomColor: palette.borderSubtle }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <StatusDot tone="accent" />
                    <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }} numberOfLines={1}>
                      {run.label?.trim() || `任务 ${run.runId.slice(0, 12)}`}
                    </Text>
                    <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                      {Math.round(run.elapsedMs / 1000)}s
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                    <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                      {run.tier} · {run.tokensUsed}/{run.maxTokens} tokens
                    </Text>
                    <TextButton label="终止" tone="danger" onPress={() => stopRun.mutate(run.runId)} />
                  </View>
                </View>
              ))
            )}

            {audit.length > 0 ? (
              <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary, marginTop: 16, marginBottom: 2 }}>
                可撤销的写操作
              </Text>
            ) : null}
            {audit.map((entry) => {
              const undone = entry.rollbackStatus !== 'none';
              return (
                <View
                  key={entry.id}
                  style={{
                    paddingVertical: 12,
                    borderBottomWidth: hairline,
                    borderBottomColor: palette.borderSubtle,
                    opacity: undone ? 0.55 : 1,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '500', color: palette.textPrimary }}>
                        {entry.summary}
                      </Text>
                      <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
                        {new Date(entry.createdAt).toLocaleString()}
                      </Text>
                    </View>
                    {entry.isReversible && !undone ? (
                      <TextButton
                        label={rollback.isPending ? '撤销中…' : '撤销'}
                        tone="muted"
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          rollback.mutate(entry.id);
                        }}
                      />
                    ) : (
                      <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                        {undone
                          ? entry.rollbackStatus === 'rolled_back'
                            ? '已撤销'
                            : '已过期'
                          : '不可撤销'}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <View>
            {permissions.length === 0 ? (
              <Text style={{ fontSize: 13, color: palette.textTertiary, paddingVertical: 16 }}>
                还没有生效中的授权
              </Text>
            ) : (
              permissions.map((permission) => (
                <View
                  key={permission.id}
                  style={{ paddingVertical: 12, borderBottomWidth: hairline, borderBottomColor: palette.borderSubtle }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
                        {permission.service}
                      </Text>
                      <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                        {permission.title || permission.scope}
                      </Text>
                    </View>
                    <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                      {permission.duration}
                    </Text>
                    <TextButton
                      label={revoking === permission.id ? '撤销中…' : '撤销'}
                      tone="danger"
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        setRevoking(permission.id);
                        revoke.mutate(permission.id, {
                          onSettled: () => setRevoking(null),
                        });
                      }}
                    />
                  </View>
                </View>
              ))
            )}
          </View>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});
