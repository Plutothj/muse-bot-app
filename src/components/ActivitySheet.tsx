import { BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Activity, ShieldCheck, Square, Pause, Undo2 } from 'lucide-react-native';
import { forwardRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { apiFetch } from '@/src/api/http';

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

export const ActivitySheet = forwardRef<BottomSheetModal>(function ActivitySheet(_props, ref) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const activities = useMuseStore((s) => s.activities);
  const permissions = useMuseStore((s) => s.permissions);
  const revokePermission = useMuseStore((s) => s.revokePermission);
  const [tab, setTab] = useState<Tab>('activity');
  const [revoking, setRevoking] = useState<string | null>(null);

  const running = activities.filter((item) => item.status === 'running');
  const timeline = activities.filter((item) => item.status !== 'running');

  // Real audit trail: every reversible write can be undone from here.
  const client = useQueryClient();
  const { data: audit = [] } = useQuery({
    queryKey: ['audit-log'],
    queryFn: async () => {
      const payload = await apiFetch<{ items?: AuditEntry[] }>('/v1/audit/logs?limit=30');
      return payload.items ?? [];
    },
    enabled: tab === 'activity',
    staleTime: 10_000,
    retry: 1,
  });

  const rollback = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ message?: string }>(`/v1/audit/${id}/rollback`, { method: 'POST' }),
    onSuccess: (result) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('已撤销', result.message ?? '操作已回滚');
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
                    key={activity.id}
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
                        {activity.label}
                      </Text>
                    </View>
                    <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{activity.detail}</Text>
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
                        onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid)}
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
            {timeline.map((activity) => (
              <View
                key={activity.id}
                style={{
                  backgroundColor: palette.bgSurface,
                  borderRadius: 16,
                  padding: 12,
                  gap: 4,
                  borderWidth: 1,
                  borderColor: palette.borderSubtle,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>{activity.label}</Text>
                  <Badge variant="secondary">
                    <Text>
                      {activity.status === 'waiting'
                        ? '待审批'
                        : activity.status === 'error'
                          ? '失败'
                          : '完成'}
                    </Text>
                  </Badge>
                </View>
                <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{activity.detail}</Text>
                <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
                  {new Date(activity.at).toLocaleTimeString()}
                </Text>
              </View>
            ))}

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
                  <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{permission.scope}</Text>
                  <Pressable
                    disabled={revoking === permission.id}
                    onPress={() => {
                      setRevoking(permission.id);
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      revokePermission(permission.id);
                      setRevoking(null);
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
