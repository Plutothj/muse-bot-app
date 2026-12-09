import { BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Activity, ShieldCheck, Square, Pause, Undo2 } from 'lucide-react-native';
import { forwardRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { showToast } from '@/src/services/toast';

import { Badge } from '@/components/ui/badge';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { MotionPresets } from '@/src/theme/motion';
import { Colors } from '@/src/theme/tokens';
import { MotiView } from 'moti';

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

export const ActivitySheet = forwardRef<BottomSheetModal>(function ActivitySheet(_props, ref) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const [tab, setTab] = useState<Tab>('activity');
  const [revoking, setRevoking] = useState<string | null>(null);

  // Live runs come from the server's run registry; the local `activities` array
  // was never populated, which is why this panel always looked empty.
  const client = useQueryClient();

  // Standing "always" grants, straight from the server. The local permissions
  // array was never written to, so this tab was permanently empty.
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

  const running = runs;
  const audit = useQuery({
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
    mutationFn: (id: string) =>
      apiFetch<{ message?: string }>(`/v1/audit/${id}/rollback`, { method: 'POST' }),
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

  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={['65%', '92%']}
      backgroundStyle={{ backgroundColor: palette.bgCanvas }}>
      <BottomSheetScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: palette.bgSurfaceElevated,
            borderRadius: 9999,
            padding: 3,
          }}>
          {(['activity', 'permissions'] as const).map((item) => {
            const active = tab === item;
            return (
              <Pressable
                key={item}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTab(item);
                }}
                style={{ flex: 1 }}>
                {active ? (
                  <MotiView
                    from={{ opacity: 0.6, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={MotionPresets.springSnappy}
                    style={{
                      paddingVertical: 8,
                      borderRadius: 9999,
                      backgroundColor: palette.bgSurface,
                      alignItems: 'center',
                      flexDirection: 'row',
                      justifyContent: 'center',
                      gap: 6,
                    }}>
                    {item === 'activity' ? (
                      <Activity size={14} color={palette.accentPrimary} />
                    ) : (
                      <ShieldCheck size={14} color={palette.accentPrimary} />
                    )}
                    <Text style={{ color: palette.accentPrimary, fontWeight: '600' }}>
                      {item === 'activity' ? '活动记录' : '已授权限'}
                    </Text>
                  </MotiView>
                ) : (
                  <View style={{ paddingVertical: 8, alignItems: 'center' }}>
                    <Text style={{ color: palette.textSecondary, fontWeight: '500' }}>
                      {item === 'activity' ? '活动记录' : '已授权限'}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>

        {tab === 'activity' ? (
          <View style={{ gap: 10 }}>
            {running.length > 0 ? (
              <>
                <Text style={{ color: palette.textTertiary, fontSize: 11.5, fontWeight: '600' }}>
                  正在进行
                </Text>
                {running.map((activity) => (
                  <View
                    key={activity.runId}
                    style={{
                      backgroundColor: palette.bgSurface,
                      borderRadius: 16,
                      padding: 12,
                      gap: 8,
                      borderWidth: 1,
                      borderColor: palette.borderSubtle,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: palette.statusRunning,
                        }}
                      />
                      <Text style={{ color: palette.textPrimary, fontWeight: '600', flex: 1 }}>
                        {activity.label?.trim() || `任务 ${activity.runId.slice(0, 12)}`}
                      </Text>
                      <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
                        {Math.round(activity.elapsedMs / 1000)}s
                      </Text>
                    </View>
                    <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
                      {activity.tier} · {activity.tokensUsed}/{activity.maxTokens} tokens
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable
                        onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)}
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 5,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor: palette.bgSurfaceElevated,
                        }}>
                        <Pause size={12} color={palette.textSecondary} />
                        <Text style={{ color: palette.textSecondary, fontSize: 12 }}>暂停</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
                          // Aborts the server run; the phone's stop button uses
                          // the same endpoint so both surfaces agree.
                          stopRun.mutate(activity.runId);
                        }}
                        disabled={stopRun.isPending}
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 5,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor: palette.bgSurfaceElevated,
                          opacity: stopRun.isPending ? 0.6 : 1,
                        }}>
                        <Square size={12} color={palette.statusDanger} />
                        <Text style={{ color: palette.statusDanger, fontSize: 12 }}>终止</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </>
            ) : null}

            <Text style={{ color: palette.textTertiary, fontSize: 11.5, fontWeight: '600', marginTop: 4 }}>
              时间轴
            </Text>
            {/* No fabricated timeline: finished work is the audit trail below,
                which is written by the server for every real state change. */}
            {running.length === 0 && audit.length === 0 ? (
              <Text style={{ color: palette.textTertiary, fontSize: 12 }}>
                还没有可展示的活动记录
              </Text>
            ) : null}

            {audit.length > 0 ? (
              <Text
                style={{ color: palette.textTertiary, fontSize: 11.5, fontWeight: '600', marginTop: 8 }}>
                可撤销的写操作
              </Text>
            ) : null}
            {audit.map((entry) => {
              const undone = entry.rollbackStatus !== 'none';
              return (
                <View
                  key={entry.id}
                  style={{
                    backgroundColor: undone ? palette.bgSubtle : palette.bgSurface,
                    borderRadius: 16,
                    padding: 12,
                    gap: 4,
                    borderWidth: 1,
                    borderColor: palette.borderSubtle,
                    opacity: undone ? 0.6 : 1,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: palette.textPrimary, fontWeight: '600', flex: 1 }}>
                      {entry.summary}
                    </Text>
                    {entry.isReversible && !undone ? (
                      <Pressable
                        disabled={rollback.isPending}
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          rollback.mutate(entry.id);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          height: 32,
                          paddingHorizontal: 10,
                          borderRadius: 9999,
                          backgroundColor: palette.bgSurfaceElevated,
                        }}>
                        <Undo2 size={12} color={palette.textSecondary} />
                        <Text style={{ color: palette.textSecondary, fontSize: 12 }}>撤销</Text>
                      </Pressable>
                    ) : (
                      <Text
                        style={{
                          color: undone ? palette.textTertiary : palette.textSecondary,
                          fontSize: 11,
                        }}>
                        {undone
                          ? entry.rollbackStatus === 'rolled_back'
                            ? '已撤销'
                            : '已过期'
                          : '外部已发出 · 不可撤销'}
                      </Text>
                    )}
                  </View>
                  <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
                    {new Date(entry.createdAt).toLocaleString()}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {permissions.length === 0 ? (
              <Text style={{ color: palette.textTertiary, fontSize: 12 }}>还没有生效中的授权</Text>
            ) : (
              permissions.map((permission) => (
                <View
                  key={permission.id}
                  style={{
                    backgroundColor: palette.bgSurface,
                    borderRadius: 16,
                    padding: 12,
                    gap: 6,
                    borderWidth: 1,
                    borderColor: palette.borderSubtle,
                  }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>
                      {permission.service}
                    </Text>
                    <Badge variant="secondary">
                      <Text>{permission.duration}</Text>
                    </Badge>
                  </View>
                  <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
                    {permission.title || permission.scope}
                  </Text>
                  <Pressable
                    disabled={revoke.isPending}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      // Optimistic lock while the request is in flight.
                      setRevoking(permission.id);
                      revoke.mutate(permission.id, {
                        onSettled: () => setRevoking(null),
                      });
                    }}
                    style={{
                      alignSelf: 'flex-start',
                      paddingVertical: 6,
                      paddingHorizontal: 12,
                      borderRadius: 9999,
                      borderWidth: 1,
                      borderColor: palette.statusDanger,
                      marginTop: 2,
                    }}>
                    <Text style={{ color: palette.statusDanger, fontSize: 12, fontWeight: '600' }}>
                      撤销
                    </Text>
                  </Pressable>
                </View>
              ))
            )}
          </View>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});
