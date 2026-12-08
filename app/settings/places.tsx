import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { MapPin, Search, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { apiFetch } from '@/src/api/http';
import { listGeofences, removeGeofence, upsertGeofence } from '@/src/services/context/Geofencing';
import { Colors } from '@/src/theme/tokens';

/**
 * Places the assistant routes from.
 *
 * Home and office are what every commute plan, weather check and proximity
 * reminder needs, and neither can be guessed — a coordinate has to come from the
 * user. Rather than embedding a map (which would ship a JS API key and its
 * security code inside the APK), this searches Amap by name and shows several
 * candidates: "望京SOHO" / "T2" / "A座" are different buildings, and picking the
 * wrong one puts every drive time hundreds of metres off.
 */

type SavedPlace = {
  key: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  source: 'user' | 'geocoded' | 'geofence';
};

type Candidate = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  type: string;
};

/** The slots that make the assistant useful; arbitrary extras are allowed too. */
const SLOTS = [
  { key: 'home', label: '家', hint: '离线提醒、路线起点都靠它' },
  { key: 'office', label: '公司', hint: '通勤提醒与出发时间估算' },
  { key: 'gym', label: '健身房', hint: '顺路提醒与运动计划' },
] as const;

function usePlaces() {
  return useQuery({
    queryKey: ['places'],
    queryFn: async () => {
      const payload = await apiFetch<{ places?: SavedPlace[] }>('/v1/places');
      return payload.places ?? [];
    },
    retry: 1,
  });
}

/** Larger, busier places need a wider radius to feel right. */
const FENCE_RADIUS: Record<string, number> = { home: 150, office: 250, gym: 200 };

/**
 * Mirrors a saved place into the local geofence list.
 *
 * Only the three semantic slots become fences: an arbitrary destination is a
 * trip target, not somewhere the user returns to often enough to watch.
 */
async function mirrorFence(input: { key: string; label: string; lat: number; lng: number }) {
  const slot = SLOTS.find((item) => item.key === input.key);
  if (!slot) return;

  const existing = listGeofences().find((fence) => fence.id === `fence-${input.key}`);
  await upsertGeofence({
    id: `fence-${input.key}`,
    label: input.label,
    tag: input.key as never,
    latitude: input.lat,
    longitude: input.lng,
    radius: FENCE_RADIUS[input.key] ?? 150,
    notifyOnEnter: true,
    notifyOnExit: existing?.notifyOnExit ?? input.key === 'home',
  });
}

export default function PlacesScreen() {
  const palette = Colors[useColorScheme()];
  const client = useQueryClient();
  const { data: places = [], isLoading } = usePlaces();

  const [editingSlot, setEditingSlot] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searching, setSearching] = useState(false);

  const save = useMutation({
    mutationFn: (input: { key: string; label: string; lat: number; lng: number; address?: string }) =>
      apiFetch('/v1/places', { method: 'POST', body: input }),
    onSuccess: (_data, variables) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // One configuration, two consumers: the planner routes from this
      // coordinate, and the OS geofence watches the same spot so boundary
      // crossings still produce context events.
      void mirrorFence(variables).catch((error) =>
        console.warn('[places] fence mirror failed', error),
      );
      setEditingSlot(null);
      setQuery('');
      setCandidates([]);
      void client.invalidateQueries({ queryKey: ['places'] });
    },
    onError: (error) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('保存失败', error instanceof Error ? error.message : '请稍后重试');
    },
  });

  const remove = useMutation({
    mutationFn: (key: string) => apiFetch(`/v1/places/${encodeURIComponent(key)}`, { method: 'DELETE' }),
    onSuccess: (_data, key) => {
      void removeGeofence(`fence-${String(key).replace('place:', '')}`).catch(() => undefined);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      void client.invalidateQueries({ queryKey: ['places'] });
    },
  });

  async function search(text: string) {
    const value = text.trim();
    if (!value) {
      setCandidates([]);
      return;
    }
    setSearching(true);
    try {
      const payload = await apiFetch<{ results?: Candidate[] }>(
        `/v1/places/suggest?q=${encodeURIComponent(value)}`,
      );
      setCandidates(payload.results ?? []);
      if ((payload.results ?? []).length === 0) {
        Alert.alert('没有找到', '试试更完整的名称，比如加城市或区');
      }
    } catch (error) {
      Alert.alert('搜索失败', error instanceof Error ? error.message : '高德未配置或网络异常');
    } finally {
      setSearching(false);
    }
  }

  function slotOf(key: string) {
    return SLOTS.find((slot) => slot.key === key);
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="flex-row items-center gap-2">
            <MapPin size={15} color={palette.accentPrimary} />
            <Text className="text-sm text-foreground">常去地点</Text>
          </CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text className="text-xs text-muted-foreground">
            Muse 用它算通勤时间、判断你在哪儿、决定什么时候提醒你。设置一次就不用再问。
          </Text>

          {isLoading ? <Text className="text-xs text-muted-foreground">加载中…</Text> : null}

          {SLOTS.map((slot) => {
            const saved = places.find((place) => place.key === `place:${slot.key}`);
            const isEditing = editingSlot === slot.key;

            return (
              <View key={slot.key} className="gap-2">
                <View className="flex-row items-center gap-2">
                  <Badge variant={saved ? 'default' : 'secondary'}>
                    <Text>{slot.label}</Text>
                  </Badge>
                  <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={1}>
                    {saved ? saved.address ?? `${saved.lat.toFixed(4)}, ${saved.lng.toFixed(4)}` : slot.hint}
                  </Text>
                  {saved ? (
                    <Pressable onPress={() => void remove.mutate(`place:${slot.key}`)}>
                      <Trash2 size={14} color={palette.statusDanger} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      setEditingSlot(isEditing ? null : slot.key);
                      setQuery('');
                      setCandidates([]);
                    }}>
                    <Text className="text-xs" style={{ color: palette.accentPrimary }}>
                      {isEditing ? '取消' : saved ? '修改' : '设置'}
                    </Text>
                  </Pressable>
                </View>

                {isEditing ? (
                  <View className="gap-2">
                    <View className="flex-row gap-2">
                      <TextInput
                        value={query}
                        onChangeText={setQuery}
                        placeholder={`搜索${slot.label}的位置，如「望京SOHO」`}
                        placeholderTextColor={palette.textTertiary}
                        className="flex-1 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
                        returnKeyType="search"
                        onSubmitEditing={() => void search(query)}
                      />
                      <Button size="sm" disabled={searching} onPress={() => void search(query)}>
                        <Search size={13} color="#FFFFFF" />
                      </Button>
                    </View>

                    {candidates.map((candidate) => (
                      <Pressable
                        key={candidate.id}
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          save.mutate({
                            key: slot.key,
                            label: slot.label,
                            lat: candidate.lat,
                            lng: candidate.lng,
                            address: candidate.address
                              ? `${candidate.name} · ${candidate.address}`
                              : candidate.name,
                          });
                        }}
                        className="rounded-lg border border-border px-3 py-2">
                        <Text className="text-sm text-foreground" numberOfLines={1}>
                          {candidate.name}
                        </Text>
                        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                          {candidate.address || candidate.type}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </CardContent>
      </Card>

      {places.length > 0 ? (
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle>
              <Text className="text-sm text-foreground">已保存</Text>
            </CardTitle>
          </CardHeader>
          <CardContent className="gap-2">
            {places.map((place) => (
              <View key={place.key} className="flex-row items-center gap-2">
                <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
                  {place.label}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {place.lat.toFixed(3)}, {place.lng.toFixed(3)}
                </Text>
              </View>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Button variant="outline" onPress={() => router.back()}>
        <Text>返回</Text>
      </Button>
    </ScrollView>
  );
}
