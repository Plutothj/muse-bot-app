import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { MapPin } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import {
  ListRow,
  PrimaryButton,
  SectionHeading,
  SpecPage,
  SurfaceBlock,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { DEFAULT_PLACE_RADIUS } from '@/src/services/context/Geofencing';
import { Typography } from '@/src/theme/tokens';

/**
 * 已记忆地点与自动围栏 — read-only view of places learned from chat/memory.
 *
 * Manual duplicate geofence editing was removed so there is only one source of
 * truth (chat &「长期记忆」); every remembered place automatically activates a
 * default-radius (~200–250m) arrival/departure geofence without extra setup.
 */

type SavedPlace = {
  key: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  defaultRadius?: number;
  source: 'user' | 'geocoded' | 'geofence';
};

export default function PlacesScreen() {
  const palette = useSpecPalette();
  const { data: places = [], isLoading } = useQuery({
    queryKey: ['places'],
    queryFn: async () => {
      const payload = await apiFetch<{ places?: SavedPlace[] }>('/v1/places');
      return payload.places ?? [];
    },
    retry: 1,
  });

  return (
    <SpecPage header={{ left: 'back', title: '已记忆地点与自动围栏' }}>
      <SurfaceBlock style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <MapPin size={16} color={palette.accentPrimary} />
          <Text style={{ fontSize: 14.5, fontWeight: '700', color: palette.textPrimary }}>
            已与「长期记忆」自动同步，无需手动配置围栏
          </Text>
        </View>
        <Text style={[Typography.caption, { color: palette.textSecondary, lineHeight: 18 }]}>
          只要你在对话里告诉 Muse 家庭或公司地址，或在「长期记忆」里修改，系统就会自动解析坐标并按默认半径（家约 200 米、公司约 250 米）开启到达与出发感知，彻底避免两处设置不一致。
        </Text>
      </SurfaceBlock>

      <SectionHeading>当前生效地点（{places.length}）</SectionHeading>
      {isLoading ? (
        <Text style={[Typography.caption, { color: palette.textTertiary }]}>读取中…</Text>
      ) : places.length === 0 ? (
        <SurfaceBlock style={{ gap: 8 }}>
          <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>还没有已识别的常用地点</Text>
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            直接在对话中告诉 Muse“我家在… / 我在…上班”，或在「长期记忆」添加即可自动生效。
          </Text>
        </SurfaceBlock>
      ) : (
        <View>
          {places.map((place, index) => {
            const bare = place.key.replace(/^place:/, '');
            const radius =
              place.defaultRadius ?? DEFAULT_PLACE_RADIUS[bare] ?? DEFAULT_PLACE_RADIUS.default;
            return (
              <ListRow
                key={place.key}
                last={index === places.length - 1}
                title={place.label}
                description={place.address || `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`}
                right={
                  <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                    自动围栏 {radius} 米
                  </Text>
                }
              />
            );
          })}
        </View>
      )}

      <PrimaryButton
        label="前往「长期记忆」查看或修改地址"
        onPress={() => router.push('/settings/memory' as never)}
      />
    </SpecPage>
  );
}
