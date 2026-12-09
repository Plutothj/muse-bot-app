import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import { getTelephonyPermissionState } from '@/src/services/device/nativeAgent';
import { simulateDeviceToolCall } from '@/src/services/context/DeviceChannel';
import { deliverProactiveMessage } from '@/src/services/context/deliverProactive';
import { isNfcEnabled, isNfcSupported, promptEnableNfc, readNextTag } from '@/src/services/context/nfcReader';
import { readClipboardSignal, syncDeviceSnapshot } from '@/src/services/context/SensorHub';
import { searchNearby, localWeather, type NearbyPlace } from '@/src/services/context/amapClient';
import {
  geofenceAtCurrentLocation,
  listGeofences,
  removeGeofence,
  syncGeofencesToSystem,
  type Geofence,
} from '@/src/services/context/Geofencing';
import {
  hasHealthConnectPermissions,
  readUiTree,
  requestHealthConnectPermissions,
} from '@/src/services/device/nativeAgent';
import { scenarios, useContextStore } from '@/src/store/useContextStore';
import type { SensingSettings } from '@/src/types/context';

const toggles: Array<{ key: keyof SensingSettings; label: string; description: string }> = [
  { key: 'motion', label: '运动状态', description: '步行 / 跑步 / 驾车跃迁' },
  { key: 'health', label: '健康数据', description: '睡眠、静息心率、HRV' },
  { key: 'device', label: '设备与外设', description: '电量、网络、蓝牙音频路由' },
  { key: 'calendar', label: '本地日历', description: '会议状态与下一场日程' },
  { key: 'clipboard', label: '剪贴板识别', description: '仅前台本地正则匹配' },
  { key: 'shareIntent', label: '系统分享入口', description: '截图 / 链接直达 Chat' },
  { key: 'nfc', label: 'NFC 场景', description: '床头 / 办公桌一碰触发' },
];

export default function SensingScreen() {
  const settings = useContextStore((s) => s.settings);
  const setSettings = useContextStore((s) => s.setSettings);
  const snapshot = useContextStore((s) => s.snapshot);
  const decisions = useContextStore((s) => s.decisions);
  const simulateScenario = useContextStore((s) => s.simulateScenario);
  const [nfcState, setNfcState] = useState<'checking' | 'supported' | 'disabled' | 'unsupported'>(
    'checking',
  );
  const [reading, setReading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supported = await isNfcSupported();
      if (cancelled) return;
      if (!supported) {
        setNfcState('unsupported');
        return;
      }
      const enabled = await isNfcEnabled();
      if (!cancelled) setNfcState(enabled ? 'supported' : 'disabled');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = [...new Set(scenarios.map((scenario) => scenario.group))];

  // Fences are stored locally; the OS keeps the registered regions.
  const [fences, setFences] = useState<Geofence[]>(() => listGeofences());
  const [fenceBusy, setFenceBusy] = useState<string | null>(null);

  async function addFence(tag: 'home' | 'office' | 'gym' | 'supermarket', label: string) {
    setFenceBusy(tag);
    try {
      const result = await geofenceAtCurrentLocation({ label, tag });
      Alert.alert(result.ok ? '已保存' : '未能保存', result.message);
      setFences(listGeofences());
    } finally {
      setFenceBusy(null);
    }
  }

  async function removeFence(id: string) {
    await removeGeofence(id);
    setFences(listGeofences());
  }

  // Amap probes: prove the location stack works without leaving this screen.
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [amapBusy, setAmapBusy] = useState<string | null>(null);

  async function probeNearby(keywords: string) {
    const current = snapshot.location;
    if (current?.lat === undefined || current?.lng === undefined) {
      Alert.alert('没有坐标', '先在上面点「同步设备快照」获取当前位置');
      return;
    }
    setAmapBusy(keywords);
    try {
      const results = await searchNearby({
        lat: current.lat,
        lng: current.lng,
        keywords,
        radius: 3000,
        limit: 5,
      });
      setNearby(results);
      if (results.length === 0) Alert.alert('没有结果', '附近没找到匹配地点，或高德 Key 未配置');
    } finally {
      setAmapBusy(null);
    }
  }

  async function probeWeather() {
    setAmapBusy('weather');
    try {
      const text = await localWeather({ city: snapshot.location?.city });
      Alert.alert('本地天气', text ?? '拿不到天气：检查高德 Key 或城市');
    } finally {
      setAmapBusy(null);
    }
  }

  async function reapplyFences() {
    const result = await syncGeofencesToSystem();
    Alert.alert(result.ok ? '已同步' : '同步失败', result.message);
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>隐私总控</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">隐身模式（暂停所有传感器上报）</Text>
            <Switch
              checked={settings.hiddenMode}
              onCheckedChange={(hiddenMode) => setSettings({ hiddenMode })}
            />
          </View>
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">位置精度</Text>
            <View className="flex-row gap-1">
              {(['off', 'city', 'exact'] as const).map((precision) => (
                <Text
                  key={precision}
                  onPress={() => setSettings({ locationPrecision: precision })}
                  className={`rounded-full px-2 py-1 text-xs ${
                    settings.locationPrecision === precision
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground'
                  }`}>
                  {precision === 'off' ? '关闭' : precision === 'city' ? '城市' : '精确'}
                </Text>
              ))}
            </View>
          </View>
          {toggles.map((item) => (
            <View key={item.key} className="flex-row items-center justify-between">
              <View className="flex-1 pr-3">
                <Text className="text-sm text-foreground">{item.label}</Text>
                <Text className="text-xs text-muted-foreground">{item.description}</Text>
              </View>
              <Switch
                checked={Boolean(settings[item.key])}
                onCheckedChange={async (value) => {
                  // Health needs a grant in Health Connect itself; flipping the
                  // toggle without it produced a switch that looked on while
                  // every read returned null.
                  if (item.key === 'health' && value) {
                    const granted = await hasHealthConnectPermissions();
                    if (!granted) {
                      Alert.alert(
                        '需要 Health Connect 授权',
                        '请在 Health Connect 中允许 Muse 读取睡眠与心率数据，然后返回开启此开关。',
                        [
                          { text: '取消', style: 'cancel' },
                          {
                            text: '去授权',
                            onPress: () => {
                              void requestHealthConnectPermissions();
                            },
                          },
                        ],
                      );
                      return;
                    }
                  }
                  setSettings({ [item.key]: value } as Partial<SensingSettings>);
                }}
              />
            </View>
          ))}
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>真实设备同步</CardTitle>
        </CardHeader>
        <CardContent className="gap-2">
          <Button
            variant="secondary"
            onPress={async () => {
              const result = await syncDeviceSnapshot();
              Alert.alert(result.ok ? '设备状态已同步' : '无法同步', result.message);
            }}>
            <Text>同步电量 / 网络 / 位置 / 日历</Text>
          </Button>
          <Button
            variant="outline"
            onPress={async () => {
              const match = await readClipboardSignal();
              Alert.alert('剪贴板检测', match ? `识别到单号：${match}` : '未匹配到航班号或快递单号');
            }}>
            <Text>检测剪贴板单号</Text>
          </Button>
          <Button
            variant="outline"
            onPress={async () => {
              const result = await simulateDeviceToolCall('device.speak_briefing', {
                text: '今天 3 场会议，2 个包裹在途。',
              });
              Alert.alert('设备工具调用', result.message);
            }}>
            <Text>模拟云端设备调用（语音简报）</Text>
          </Button>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>Android Dev 工具箱</CardTitle>
        </CardHeader>
        <CardContent className="gap-2">
          <Button
            variant="outline"
            onPress={async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-cal-${Date.now()}`,
                tool: 'device.calendar_list_events',
                args: {
                  startDateIso: new Date().toISOString(),
                  endDateIso: new Date(Date.now() + 864e5).toISOString(),
                },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('日历读取', result.message);
            }}>
            <Text>读取明天日程</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              const start = new Date(Date.now() + 3600_000);
              const result = await dispatchDeviceTool({
                callId: `dev-upsert-${Date.now()}`,
                tool: 'device.calendar_upsert_event',
                args: {
                  title: 'Muse 测试日程',
                  startDateIso: start.toISOString(),
                  endDateIso: new Date(start.getTime() + 1800_000).toISOString(),
                  alarmOffsetsMinutes: [-120, -30],
                },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('创建日程（含双提醒）', result.message);
            }}>
            <Text>创建带 2 个提醒的测试日程</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-alarm-${Date.now()}`,
                tool: 'device.set_alarm_or_timer',
                args: { mode: 'timer', durationSec: 60, label: 'Muse 一分钟测试' },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('系统闹钟', result.message);
            }}>
            <Text>设置 1 分钟后的系统闹钟</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              // Permission-only check: deliberately never sends anything, so it
              // is safe to tap while testing. The send path itself is approval
              // gated and only reachable from a confirmed agent action.
              const state = await getTelephonyPermissionState();
              Alert.alert(
                '短信与拨号权限',
                `短信（SEND_SMS）：${state.sms ? '已授予' : '未授予 → 将改为打开短信界面预填'}\n` +
                  `拨号（CALL_PHONE）：${state.call ? '已授予' : '未授予 → 将改为打开拨号盘预填'}`,
              );
            }}>
            <Text>检查短信 / 拨号权限</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-usage-${Date.now()}`,
                tool: 'device.get_usage_summary',
                args: { range: 'today' },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('使用时长', result.message);
            }}>
            <Text>读取今日使用时长摘要</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              const tree = await readUiTree();
              if (!tree) {
                Alert.alert('无法读取 UI 树', '请先在 Android 权限页开启无障碍服务');
                return;
              }
              const summary = (tree.nodes as Array<{ type?: string; text?: string }>)
                .slice(0, 8)
                .map((node) => `${node.type ?? '?'}: ${node.text ?? ''}`)
                .join('\n');
              Alert.alert(
                `UI 树 · ${tree.packageName}`,
                `${tree.nodes.length} 个可交互节点 · hash ${tree.screenHash}\n\n${summary}`,
              );
            }}>
            <Text>测试读取当前 UI 树</Text>
          </Button>

          <Button
            variant="outline"
            onPress={async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-perm-${Date.now()}`,
                tool: 'device.android_permission_status',
                args: {},
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('原生权限状态', result.message);
            }}>
            <Text>检查无障碍 / 通知 / 使用统计权限</Text>
          </Button>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>当前上下文快照</CardTitle>
        </CardHeader>
        <CardContent className="gap-1">
          <Text className="text-xs text-muted-foreground">
            {snapshot.location?.city ?? '未知'} · {snapshot.location?.placeTag ?? 'unknown'} ·{' '}
            {snapshot.motion?.currentActivity ?? 'unknown'} · 步数 {snapshot.motion?.todaySteps ?? 0}
          </Text>
          <Text className="text-xs text-muted-foreground">
            电量{' '}
            {snapshot.device.batteryLevel === undefined
              ? '未知'
              : `${Math.round(snapshot.device.batteryLevel * 100)}%`}{' '}
            · 网络 {snapshot.device.networkType} · 最近决策 {decisions[0]?.tier ?? '—'}
          </Text>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>位置与本地生活（高德）</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text className="text-xs text-muted-foreground">
            当前：{snapshot.location?.placeName ?? "未知"}
            {snapshot.location?.city ? ` · ${snapshot.location.city}` : ""}
            {snapshot.location?.placeTag ? ` · ${snapshot.location.placeTag}` : ""}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {["咖啡", "餐饮", "超市", "药店"].map((keyword) => (
              <Button
                key={keyword}
                variant="outline"
                size="sm"
                disabled={amapBusy !== null}
                onPress={() => void probeNearby(keyword)}>
                <Text>{amapBusy === keyword ? "查询中…" : `附近${keyword}`}</Text>
              </Button>
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={amapBusy !== null}
              onPress={() => void probeWeather()}>
              <Text>{amapBusy === "weather" ? "查询中…" : "本地天气"}</Text>
            </Button>
          </View>
          {nearby.length > 0 ? (
            <View className="gap-1">
              {nearby.map((place) => (
                <View key={place.id} className="flex-row items-center gap-2">
                  <Text className="flex-1 text-xs text-foreground" numberOfLines={1}>
                    {place.name}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    {place.distance >= 1000
                      ? `${(place.distance / 1000).toFixed(1)}km`
                      : `${Math.round(place.distance)}m`}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </CardContent>
      </Card>
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>地理围栏</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text className="text-xs text-muted-foreground">
            围栏由系统在后台唤醒，不持续定位。需要「始终允许」定位权限。
          </Text>
          {fences.length === 0 ? (
            <Text className="text-xs text-muted-foreground">还没有围栏</Text>
          ) : (
            fences.map((fence) => (
              <View key={fence.id} className="flex-row items-center gap-2">
                <Badge variant="secondary">
                  <Text>{fence.tag}</Text>
                </Badge>
                <Text className="flex-1 text-sm text-foreground">{fence.label}</Text>
                <Text className="text-xs text-muted-foreground">{fence.radius}m</Text>
                <Pressable onPress={() => void removeFence(fence.id)}>
                  <Text className="text-xs text-destructive">删除</Text>
                </Pressable>
              </View>
            ))
          )}
          <View className="flex-row flex-wrap gap-2">
            {([
              { tag: 'home', label: '家' },
              { tag: 'office', label: '公司' },
              { tag: 'gym', label: '健身房' },
              { tag: 'supermarket', label: '常去超市' },
            ] as const).map((item) => (
              <Button
                key={item.tag}
                variant="outline"
                size="sm"
                disabled={fenceBusy !== null}
                onPress={() => void addFence(item.tag, item.label)}>
                <Text>{fenceBusy === item.tag ? '定位中…' : `设为${item.label}`}</Text>
              </Button>
            ))}
          </View>
          <Button variant="secondary" size="sm" onPress={() => void reapplyFences()}>
            <Text>重新同步围栏到系统</Text>
          </Button>
        </CardContent>
      </Card>

      {/* Real NFC reader. Tap a written tag to fire the same nfc.tag_scanned
          event the simulator produces, so routines work with a physical sticker. */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>NFC 标签</CardTitle>
        </CardHeader>
        <CardContent className="gap-3 pt-0">
          <Text className="text-sm text-muted-foreground">
            读取一张已写入文字（如 <Text className="text-xs">bedside_night_routine</Text>）的标签，触发对应的场景流程。
          </Text>
          <View className="flex-row items-center justify-between">
            <Badge variant="secondary">
              <Text>{nfcState === 'supported' ? '可用' : nfcState === 'disabled' ? 'NFC 未开启' : '不支持'}</Text>
            </Badge>
            <Button
              variant="secondary"
              size="sm"
              disabled={reading || nfcState === 'unsupported'}
              onPress={async () => {
                if (nfcState === 'disabled') {
                  await promptEnableNfc();
                  return;
                }
                setReading(true);
                try {
                  const tag = await readNextTag();
                  if (!tag) {
                    Alert.alert('没有读到标签', '请把手机背面贴近标签后重试');
                    return;
                  }
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  const decision = simulateScenario({
                    id: `nfc-${tag.tag}`,
                    label: `NFC：${tag.tag}`,
                    group: '无屏与外设',
                    eventType: 'nfc.tag_scanned',
                    payload: { tag: tag.tag, tech: tag.tech },
                    snapshotDelta: {},
                  });
                  await deliverProactiveMessage({
                    decision,
                    source: 'NFC 标签',
                  });
                } finally {
                  setReading(false);
                }
              }}>
              <Text>{reading ? '等待贴近…' : nfcState === 'disabled' ? '去开启 NFC' : '读取标签'}</Text>
            </Button>
          </View>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>Jarvis 传感器调试面板</CardTitle>
        </CardHeader>
        <CardContent className="gap-4">
          {groups.map((group) => (
            <View key={group} className="gap-2">
              <Badge variant="secondary" className="self-start">
                <Text>{group}</Text>
              </Badge>
              <View className="flex-row flex-wrap gap-2">
                {scenarios
                  .filter((scenario) => scenario.group === group)
                  .map((scenario) => (
                    <Button
                      key={scenario.id}
                      variant="outline"
                      size="sm"
                      onPress={() => {
                        const decision = simulateScenario(scenario);
                        void deliverProactiveMessage({
                          decision,
                          source: scenario.group,
                        }).then((delivered) => {
                          Alert.alert(
                            delivered ? decision.title ?? '主动提醒' : '静默处理',
                            delivered
                              ? `${decision.body ?? ''}\n\n已插入对话流 · Tier ${decision.tier}`
                              : `未触达：${decision.reason ?? 'Tier 0'}`,
                          );
                        });
                      }}>
                      <Text className="text-xs">{scenario.label}</Text>
                    </Button>
                  ))}
              </View>
            </View>
          ))}
        </CardContent>
      </Card>
    </ScrollView>
  );
}
