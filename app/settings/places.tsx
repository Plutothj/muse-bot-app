import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, PanResponder, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import {
  FieldInput,
  ListRow,
  SpecPage,
  SurfaceBlock,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { Typography } from '@/src/theme/tokens';
import { listGeofences, removeGeofence, upsertGeofence } from '@/src/services/context/Geofencing';

/**
 * 常去地点 — a schematic fence preview, a radius slider, and one hairline list.
 *
 * The prototype's map is a grid + circle rather than real tiles; keeping it
 * schematic avoids shipping a map key and makes the radius the only thing that
 * changes when you drag.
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

const SLOTS = [
  { key: 'home', label: '家', hint: '离线提醒、路线起点都靠它' },
  { key: 'office', label: '公司', hint: '通勤提醒与出发时间估算' },
  { key: 'gym', label: '健身房', hint: '顺路提醒与运动计划' },
] as const;

const FENCE_RADIUS: Record<string, number> = { home: 150, office: 250, gym: 200 };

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

export default function PlacesScreen() {
  const palette = useSpecPalette();
  const client = useQueryClient();
  const { data: places = [], isLoading } = usePlaces();

  const [selected, setSelected] = useState<string>('home');
  const [editingSlot, setEditingSlot] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [fences, setFences] = useState(() => listGeofences());

  const placeOf = (slot: string) => places.find((place) => place.key === `place:${slot}`);
  const fenceOf = (slot: string) => fences.find((fence) => fence.id === `fence-${slot}`);

  const selectedPlace = placeOf(selected);
  const [radius, setRadius] = useState(fenceOf(selected)?.radius ?? FENCE_RADIUS[selected] ?? 150);

  useEffect(() => {
    setRadius(fenceOf(selected)?.radius ?? FENCE_RADIUS[selected] ?? 150);
    // `fences` is intentionally read through the current snapshot when the
    // selection changes; adding it would reset the slider mid-drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useEffect(() => {
    if (places.length === 0) return;
    if (placeOf(selected)) return;
    const first = SLOTS.find((slot) => placeOf(slot.key));
    if (first) setSelected(first.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places]);

  const save = useMutation({
    mutationFn: (input: { key: string; label: string; lat: number; lng: number; address?: string }) =>
      apiFetch('/v1/places', { method: 'POST', body: input }),
    onSuccess: (_data, variables) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const fence = listGeofences().find((item) => item.id === `fence-${variables.key}`);
      void upsertGeofence({
        id: `fence-${variables.key}`,
        label: variables.label,
        tag: variables.key as never,
        latitude: variables.lat,
        longitude: variables.lng,
        // Amap suggest/geocode returns GCJ-02; Android geofences run in WGS-84.
        crs: 'gcj02',
        radius: fence?.radius ?? FENCE_RADIUS[variables.key] ?? 150,
        notifyOnEnter: true,
        notifyOnExit: fence?.notifyOnExit ?? variables.key === 'home',
      })
        .then(() => setFences(listGeofences()))
        .catch((error) => console.warn('[places] fence mirror failed', error));
      setEditingSlot(null);
      setQuery('');
      setCandidates([]);
      setSelected(variables.key);
      void client.invalidateQueries({ queryKey: ['places'] });
    },
    onError: (error) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('保存失败', error instanceof Error ? error.message : '请稍后重试');
    },
  });

  const remove = useMutation({
    mutationFn: (slot: string) =>
      apiFetch(`/v1/places/${encodeURIComponent(`place:${slot}`)}`, { method: 'DELETE' }),
    onSuccess: (_data, slot) => {
      void removeGeofence(`fence-${slot}`).catch(() => undefined);
      setFences(listGeofences());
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
      const payload = await apiFetch<{ results?: Candidate[] }>(`/v1/places/suggest?q=${encodeURIComponent(value)}`);
      setCandidates(payload.results ?? []);
      if ((payload.results ?? []).length === 0) Alert.alert('没有找到', '试试更完整的名称，比如加城市或区');
    } catch (error) {
      Alert.alert('搜索失败', error instanceof Error ? error.message : '高德未配置或网络异常');
    } finally {
      setSearching(false);
    }
  }

  function commitRadius(next: number) {
    const slot = SLOTS.find((item) => item.key === selected);
    const place = selectedPlace;
    if (!slot || !place) return;
    const fence = fenceOf(selected);
    void upsertGeofence({
      id: `fence-${slot.key}`,
      label: place.label || slot.label,
      tag: slot.key as never,
      latitude: place.lat,
      longitude: place.lng,
      crs: 'gcj02',
      radius: next,
      notifyOnEnter: true,
      notifyOnExit: fence?.notifyOnExit ?? slot.key === 'home',
    })
      .then(() => setFences(listGeofences()))
      .catch((error) => console.warn('[places] radius save failed', error));
  }

  const slot = SLOTS.find((item) => item.key === selected) ?? SLOTS[0];
  const circleSize = Math.round(48 + (radius / 500) * 86);
  const customPlaces = places.filter((place) => !SLOTS.some((item) => place.key === `place:${item.key}`));

  return (
    <SpecPage header={{ left: 'back', title: '常去地点' }}>
      {/* Schematic fence map */}
      <View
        style={{
          height: 176,
          borderRadius: 16,
          backgroundColor: palette.bgSubtle,
          borderWidth: hairline,
          borderColor: palette.borderSubtle,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <View
            key={`v${index}`}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${(index + 0.5) * 16.66}%`,
              width: hairline,
              backgroundColor: palette.borderSubtle,
              opacity: 0.7,
            }}
          />
        ))}
        {[0, 1, 2, 3, 4].map((index) => (
          <View
            key={`h${index}`}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: `${(index + 0.5) * 20}%`,
              height: hairline,
              backgroundColor: palette.borderSubtle,
              opacity: 0.7,
            }}
          />
        ))}
        {selectedPlace ? (
          <View
            style={{
              width: circleSize,
              height: circleSize,
              borderRadius: circleSize / 2,
              backgroundColor: 'rgba(10,107,255,0.14)',
              borderWidth: 1.5,
              borderColor: palette.accentPrimary,
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 2,
            }}>
            <View
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: palette.accentPrimary,
                borderWidth: 2,
                borderColor: '#FFFFFF',
              }}
            />
          </View>
        ) : (
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>设置地点后显示围栏</Text>
        )}
        <View
          style={{
            position: 'absolute',
            left: 12,
            bottom: 10,
            paddingVertical: 4,
            paddingHorizontal: 10,
            borderRadius: 8,
            backgroundColor: palette.bgCanvas,
            zIndex: 3,
          }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>
            {selectedPlace?.label ?? slot.label}
            {selectedPlace ? ` · 半径 ${radius}m` : ' · 未设置'}
          </Text>
        </View>
      </View>

      {/* Radius */}
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>围栏触发半径</Text>
          <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>{radius} 米</Text>
        </View>
        <RadiusSlider
          value={radius}
          disabled={!selectedPlace}
          onChange={setRadius}
          onRelease={commitRadius}
        />
      </View>

      {/* Places */}
      <View>
        {isLoading ? (
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>加载中…</Text>
        ) : (
          SLOTS.map((item, index) => {
            const place = placeOf(item.key);
            const isEditing = editingSlot === item.key;
            return (
              <View key={item.key}>
                <ListRow
                  last={index === SLOTS.length - 1 && !isEditing && customPlaces.length === 0}
                  title={item.label}
                  titleStyle={{ fontWeight: '600', color: item.key === selected ? palette.accentPrimary : palette.textPrimary }}
                  description={place ? (place.address ?? `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`) : item.hint}
                  right={
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      {place ? (
                        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                          {(fenceOf(item.key)?.radius ?? FENCE_RADIUS[item.key] ?? 150)}m
                        </Text>
                      ) : null}
                      <TextButton
                        label={isEditing ? '取消' : place ? '修改' : '设置'}
                        onPress={() => {
                          setSelected(item.key);
                          setEditingSlot(isEditing ? null : item.key);
                          setQuery('');
                          setCandidates([]);
                        }}
                      />
                    </View>
                  }
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setSelected(item.key);
                  }}
                />
                {isEditing ? (
                  <SurfaceBlock style={{ marginVertical: 10, gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <FieldInput
                          value={query}
                          onChangeText={setQuery}
                          placeholder={`搜索${item.label}的位置`}
                          returnKeyType="search"
                          onSubmitEditing={() => void search(query)}
                        />
                      </View>
                      <TextButton label={searching ? '搜索中…' : '搜索'} onPress={() => void search(query)} />
                    </View>
                    {candidates.map((candidate) => (
                      <ListRow
                        key={candidate.id}
                        title={candidate.name}
                        description={candidate.address || candidate.type}
                        right={<TextButton label="设为此处" onPress={() => save.mutate({
                          key: item.key,
                          label: item.label,
                          lat: candidate.lat,
                          lng: candidate.lng,
                          address: candidate.address ? `${candidate.name} · ${candidate.address}` : candidate.name,
                        })} />}
                      />
                    ))}
                    {place ? (
                      <TextButton
                        label="删除这个地点"
                        tone="danger"
                        onPress={() =>
                          Alert.alert(`删除「${item.label}」？`, '围栏与通勤提醒会一并失效。', [
                            { text: '取消', style: 'cancel' },
                            { text: '删除', style: 'destructive', onPress: () => remove.mutate(item.key) },
                          ])
                        }
                      />
                    ) : null}
                  </SurfaceBlock>
                ) : null}
              </View>
            );
          })
        )}
        {customPlaces.map((place) => (
          <ListRow
            key={place.key}
            title={place.label}
            description={place.address ?? `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`}
            value={`${place.lat.toFixed(3)}, ${place.lng.toFixed(3)}`}
          />
        ))}
      </View>
    </SpecPage>
  );
}

/**
 * Range slider with the prototype's 6px track and 20px knob.
 *
 * `@react-native-community/slider` is not in the dev client, and pulling a
 * native module in for one control would force a rebuild; PanResponder keeps
 * the drag on the JS thread but the control is a single, low-frequency surface.
 */
function RadiusSlider({
  value,
  onChange,
  onRelease,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  onRelease: (value: number) => void;
  disabled?: boolean;
}) {
  const palette = useSpecPalette();
  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;

  const pct = Math.max(0, Math.min(1, (value - 100) / 400));

  const responder = useMemo(() => {
    function update(locationX: number) {
      if (widthRef.current <= 0) return;
      const ratio = Math.max(0, Math.min(1, locationX / widthRef.current));
      const stepped = Math.round((100 + ratio * 400) / 50) * 50;
      onChange(stepped);
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabled,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        !disabled && Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderGrant: (event) => update(event.nativeEvent.locationX),
      onPanResponderMove: (event) => update(event.nativeEvent.locationX),
      onPanResponderRelease: (event) => {
        update(event.nativeEvent.locationX);
        Haptics.selectionAsync();
        onRelease(valueRef.current);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, onChange, onRelease]);

  return (
    <View
      onLayout={(event) => {
        widthRef.current = event.nativeEvent.layout.width;
        setWidth(event.nativeEvent.layout.width);
      }}
      {...responder.panHandlers}
      style={{ height: 32, justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
      <View style={{ height: 6, borderRadius: 99, backgroundColor: palette.bgSurfaceElevated, overflow: 'hidden' }}>
        <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: palette.accentPrimary }} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: Math.max(0, pct * Math.max(0, width - 20)),
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: palette.bgCanvas,
          borderWidth: 2,
          borderColor: palette.accentPrimary,
          shadowColor: '#000000',
          shadowOpacity: 0.12,
          shadowRadius: 3,
          shadowOffset: { width: 0, height: 1 },
          elevation: 2,
        }}
      />
    </View>
  );
}
