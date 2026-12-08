import { BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet';
import { forwardRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors } from '@/src/theme/tokens';

export const ActivitySheet = forwardRef<BottomSheetModal>(function ActivitySheet(_props, ref) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const activities = useMuseStore((s) => s.activities);
  const permissions = useMuseStore((s) => s.permissions);
  const revokePermission = useMuseStore((s) => s.revokePermission);
  const [tab, setTab] = useState<'activity' | 'permissions'>('activity');

  return (
    <BottomSheetModal ref={ref} snapPoints={['65%', '92%']} backgroundStyle={{ backgroundColor: palette.bgCanvas }}>
      <BottomSheetView style={{ flex: 1, padding: 16, gap: 16 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['activity', 'permissions'] as const).map((item) => (
            <Pressable
              key={item}
              onPress={() => setTab(item)}
              style={{
                flex: 1,
                paddingVertical: 8,
                borderRadius: 9999,
                backgroundColor: tab === item ? palette.accentSoft : palette.bgSurfaceElevated,
                alignItems: 'center',
              }}>
              <Text style={{ color: tab === item ? palette.accentPrimary : palette.textSecondary, fontWeight: '600' }}>
                {item === 'activity' ? '活动记录' : '已授权限'}
              </Text>
            </Pressable>
          ))}
        </View>

        {tab === 'activity' ? (
          <View style={{ gap: 10 }}>
            {activities.map((activity) => (
              <View
                key={activity.id}
                style={{ backgroundColor: palette.bgSurface, borderRadius: 16, padding: 12, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>{activity.label}</Text>
                  <Badge variant="secondary">
                    <Text>
                      {activity.status === 'running'
                        ? '进行中'
                        : activity.status === 'waiting'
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
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {permissions.map((permission) => (
              <View
                key={permission.id}
                style={{ backgroundColor: palette.bgSurface, borderRadius: 16, padding: 12, gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>{permission.service}</Text>
                  <Badge variant="secondary">
                    <Text>{permission.duration}</Text>
                  </Badge>
                </View>
                <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{permission.scope}</Text>
                <Button variant="outline" size="sm" onPress={() => revokePermission(permission.id)}>
                  <Text>撤销</Text>
                </Button>
              </View>
            ))}
          </View>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
});
