import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Platform, Pressable, Text, View } from 'react-native';

import {
  fetchBrainRuns,
  triggerBrainProbe,
  type BrainProbeResponse,
  type BrainRunsResponse,
} from '@/src/api/proactivity';
import { restorePII } from '@/src/ai/local/piiRedaction';

import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  ListRow,
  Segmented,
  SectionHeading,
  SpecPage,
  SpecSwitch,
  StatusDot,
  SurfaceBlock,
  TextButton,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { apiFetch } from '@/src/api/http';
import { Typography } from '@/src/theme/tokens';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import { probeCurrentPosture, syncMotionSnapshot } from '@/src/services/context/MotionTracker';
import { wgs84ToGcj02 } from '@/src/services/context/geo';
import { refreshLocationIfMoved } from '@/src/services/context/locationRefresher';
import { diagnoseLocation } from '@/src/services/device/liveSensors';
import {
  getLocationProvidersState,
  getTelephonyPermissionState,
  readUiTree,
  type NativeLocationProvidersState,
} from '@/src/services/device/nativeAgent';
import {
  inspectPermission,
  isPermissionUsable,
  openLocationSourceSettings,
  type PermissionCheckResult,
} from '@/src/services/permissions/orchestrator';
import { showToast } from '@/src/services/toast';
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
import { scenarios, useContextStore } from '@/src/store/useContextStore';
import type { SensingSettings } from '@/src/types/context';

/**
 * 情境感知 — the prototype's two controls (precision + four switches) stay on
 * top; the real sensor probe, geofence and dev simulator tools live below in
 * the same flat row language instead of nested cards.
 */

const PRIMARY_TOGGLES: Array<{ key: keyof SensingSettings; label: string; description: string }> = [
  { key: 'motion', label: '运动与通勤状态', description: '识别步行、跑步、驾车或静止' },
  { key: 'health', label: '健康数据', description: '通过 Health Connect 读取睡眠与步数' },
  { key: 'calendar', label: '系统日历', description: '提前 24 小时同步会议与航班' },
];

const SECONDARY_TOGGLES: Array<{ key: keyof SensingSettings; label: string; description: string }> = [
  { key: 'device', label: '设备与外设', description: '电量、网络与蓝牙音频路由' },
  { key: 'clipboard', label: '剪贴板识别', description: '仅前台本地正则匹配，不上传原文' },
  { key: 'shareIntent', label: '系统分享入口', description: '截图与链接直达对话' },
  { key: 'nfc', label: 'NFC 场景', description: '床头、办公桌一碰触发' },
];

const PRECISION_ITEMS = [
  { key: 'off' as const, label: '关闭', testID: 'precision-off' },
  { key: 'city' as const, label: '仅城市', testID: 'precision-city' },
  { key: 'exact' as const, label: '精确位置', testID: 'precision-exact' },
];

export default function SensingScreen() {
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const settings = useContextStore((s) => s.settings);
  const setSettings = useContextStore((s) => s.setSettings);
  const shadowMode = useContextStore((s) => s.shadowMode);
  const setShadowMode = useContextStore((s) => s.setShadowMode);
  const snapshot = useContextStore((s) => s.snapshot);
  const decisions = useContextStore((s) => s.decisions);
  const simulateScenario = useContextStore((s) => s.simulateScenario);

  const [nfcState, setNfcState] = useState<'checking' | 'supported' | 'disabled' | 'unsupported'>('checking');
  const [reading, setReading] = useState(false);
  const [fences, setFences] = useState<Geofence[]>(() => listGeofences());
  const [fenceBusy, setFenceBusy] = useState<string | null>(null);
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [amapBusy, setAmapBusy] = useState<string | null>(null);
  const [locCheck, setLocCheck] = useState<PermissionCheckResult | null>(null);
  const [nativeLocState, setNativeLocState] = useState<NativeLocationProvidersState | null>(null);
  const [locTesting, setLocTesting] = useState(false);
  const [locDiag, setLocDiag] = useState<string | null>(null);
  const [postureText, setPostureText] = useState<string | null>(null);
  const [postureTesting, setPostureTesting] = useState(false);
  const [brainData, setBrainData] = useState<BrainRunsResponse | null>(null);
  const [brainLoading, setBrainLoading] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<BrainProbeResponse | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const refreshBrainConsole = useCallback(async () => {
    setBrainLoading(true);
    try {
      const data = await fetchBrainRuns(10);
      setBrainData(data);
      if (data.settings?.shadowMode !== undefined) {
        useContextStore.setState({ shadowMode: data.settings.shadowMode });
      }
    } catch {
      // Cloud unreachable — keep existing state quietly.
    } finally {
      setBrainLoading(false);
    }
  }, []);

  async function handleBrainProbe() {
    if (probeBusy) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setProbeBusy(true);
    try {
      // Sync latest on-device atomic signals before waking the cloud brain.
      await syncDeviceSnapshot().catch(() => undefined);
      const res = await triggerBrainProbe({ execute: false });
      setProbeResult(res);
      showToast(`大脑决策：${res.run?.action ?? res.outcome}`);
      void refreshBrainConsole();
    } catch (error) {
      Alert.alert(
        '唤醒大脑失败',
        error instanceof Error ? error.message : '请确认云端服务已启动且网络畅通',
      );
    } finally {
      setProbeBusy(false);
    }
  }

  const refreshLocStatus = useCallback(async () => {
    const [perm, providers] = await Promise.all([
      inspectPermission('location'),
      Platform.OS === 'android' ? getLocationProvidersState() : Promise.resolve(null),
    ]);
    setLocCheck(perm);
    setNativeLocState(providers);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshLocStatus();
      void refreshBrainConsole();
    }, [refreshLocStatus, refreshBrainConsole]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshLocStatus();
    });
    return () => sub.remove();
  }, [refreshLocStatus]);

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

  async function toggle(key: keyof SensingSettings, value: boolean) {
    if (value && (key === 'health' || key === 'calendar' || key === 'motion')) {
      const check = await inspectPermission(key);
      if (!isPermissionUsable(check.status)) {
        sheets.openPermissionPrimer(key, {
          onResolved: (resolved) => {
            if (isPermissionUsable(resolved.status)) {
              setSettings({ [key]: true } as Partial<SensingSettings>);
              void syncDeviceSnapshot();
            }
          },
        });
        return;
      }
    }
    setSettings({ [key]: value } as Partial<SensingSettings>);
    if (value) void syncDeviceSnapshot();
  }

  async function handlePrecisionChange(precision: 'off' | 'city' | 'exact') {
    if (precision === 'off') {
      setSettings({ locationPrecision: 'off' });
      void syncDeviceSnapshot();
      return;
    }
    const check = await inspectPermission('location');
    if (!isPermissionUsable(check.status)) {
      sheets.openPermissionPrimer('location', {
        onResolved: (resolved) => {
          void refreshLocStatus();
          if (isPermissionUsable(resolved.status)) {
            setSettings({ locationPrecision: precision });
            void refreshLocationIfMoved(true);
          }
        },
      });
      return;
    }
    setSettings({ locationPrecision: precision });
    void refreshLocationIfMoved(true).then(() => void refreshLocStatus());
  }

  async function testLiveLocation() {
    if (locTesting) return;
    const check = await inspectPermission('location');
    if (!isPermissionUsable(check.status)) {
      sheets.openPermissionPrimer('location', {
        onResolved: () => void refreshLocStatus(),
      });
      return;
    }
    if (check.meta?.servicesEnabled === false) {
      Alert.alert('系统定位总开关未开启', '请先打开手机系统的「位置信息」总开关。', [
        { text: '取消', style: 'cancel' },
        { text: '去打开', onPress: () => void openLocationSourceSettings() },
      ]);
      return;
    }
    setLocTesting(true);
    try {
      const [syncResult, diag] = await Promise.all([
        syncDeviceSnapshot({ forceFreshLocation: true }),
        diagnoseLocation(),
      ]);
      setLocDiag(diag);
      await refreshLocStatus();
      showToast(syncResult.ok ? '定位已刷新' : '定位刷新失败');
    } finally {
      setLocTesting(false);
    }
  }

  async function addFence(tag: 'home' | 'office' | 'gym' | 'supermarket', label: string) {
    setFenceBusy(tag);
    try {
      const result = await geofenceAtCurrentLocation({ label, tag });
      if (!result.ok && result.code === 'permission_required') {
        sheets.openPermissionPrimer('location', {
          focusBackgroundLocation: true,
          onResolved: () => void refreshLocStatus(),
        });
        return;
      }
      if (result.ok && result.fence) {
        // Mirror to cloud saved places in GCJ-02 so cloud trip/place tools agree!
        const gcj =
          Platform.OS === 'android'
            ? wgs84ToGcj02(result.fence.latitude, result.fence.longitude)
            : { lat: result.fence.latitude, lng: result.fence.longitude };
        void apiFetch('/v1/places', {
          method: 'POST',
          body: {
            key: tag,
            label,
            lat: gcj.lat,
            lng: gcj.lng,
            address: snapshot.location?.address ?? snapshot.location?.placeName,
          },
        }).catch(() => undefined);
      }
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

  async function probeNearby(keywords: string) {
    const current = snapshot.location;
    if (current?.lat === undefined || current?.lng === undefined) {
      Alert.alert('没有坐标', '先点「同步设备快照」获取当前位置');
      return;
    }
    setAmapBusy(keywords);
    try {
      const results = await searchNearby({ lat: current.lat, lng: current.lng, keywords, radius: 3000, limit: 5 });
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

  async function readNfc() {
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
      await deliverProactiveMessage({ decision, source: 'NFC 标签' });
    } finally {
      setReading(false);
    }
  }

  const precisionLabel = PRECISION_ITEMS.find((item) => item.key === settings.locationPrecision)?.label;

  return (
    <SpecPage header={{ left: 'back', title: '情境感知' }}>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>定位上报精度</Text>
        <Segmented
          items={PRECISION_ITEMS}
          value={settings.locationPrecision}
          onChange={(precision) => void handlePrecisionChange(precision)}
        />
        <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
          选择「精确位置」时，地址解析、围栏与位置变化主动提醒会使用原生定位实时更新。
        </Text>
      </View>

      {/* Live Location Readiness & Test Card */}
      <SurfaceBlock style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusDot
              tone={
                locCheck?.status === 'granted' && locCheck.meta?.servicesEnabled !== false
                  ? 'ok'
                  : locCheck?.status === 'partial'
                    ? 'warn'
                    : 'danger'
              }
            />
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              位置状态：{locCheck?.badge ?? '检测中…'}
              {nativeLocState?.watching ? ' · 移动监听中' : ''}
            </Text>
          </View>
          <TextButton
            label={locTesting ? '定位中…' : '立即定位'}
            disabled={locTesting}
            onPress={() => void testLiveLocation()}
          />
        </View>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          {snapshot.location?.placeName || snapshot.location?.city
            ? `${[snapshot.location.city, snapshot.location.district, snapshot.location.placeName].filter(Boolean).join(' · ')}（${snapshot.location.placeTag}）`
            : '尚未获取到位置坐标，可点右侧「立即定位」测试'}
        </Text>
        {snapshot.location?.lat !== undefined && snapshot.location?.lng !== undefined ? (
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            {snapshot.location.lat.toFixed(5)}, {snapshot.location.lng.toFixed(5)}
            {snapshot.location.accuracyM ? ` · ±${snapshot.location.accuracyM}m` : ''}
            {snapshot.location.provider ? ` · ${snapshot.location.provider}` : ''}
          </Text>
        ) : null}
        {locDiag ? (
          <Text style={[Typography.caption, { color: palette.textTertiary }]} selectable>
            {locDiag}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2 }}>
          <TextButton
            label={locCheck?.status === 'partial' ? '升级为「始终允许」' : '配置位置权限'}
            onPress={() =>
              sheets.openPermissionPrimer('location', {
                focusBackgroundLocation: locCheck?.status === 'partial',
                onResolved: () => void refreshLocStatus(),
              })
            }
          />
          {locCheck?.meta?.servicesEnabled === false ? (
            <TextButton
              label="打开系统位置总开关"
              tone="danger"
              onPress={() => void openLocationSourceSettings()}
            />
          ) : null}
        </View>
      </SurfaceBlock>

      {/* Low-Power Motion, Audio & Foreground Posture Card */}
      <SurfaceBlock style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusDot tone={settings.motion ? 'ok' : 'muted'} />
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              状态感知：{snapshot.motion?.currentActivity ?? 'unknown'} · {snapshot.motion?.todaySteps ?? 0} 步
            </Text>
          </View>
          <TextButton
            label={postureTesting ? '采样中…' : '实测姿态'}
            disabled={postureTesting}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setPostureTesting(true);
              void Promise.all([syncMotionSnapshot(), probeCurrentPosture()])
                .then(([motion, posture]) => {
                  const map: Record<string, string> = {
                    desk_still: '桌面平放静止',
                    handheld_still: '手持静止',
                    handheld_active: '手持微动/使用中',
                    moving_rhythmic: '行进或乘车震动中',
                    screen_off: '息屏保护未采样',
                    unavailable: '设备不支持加速度计',
                  };
                  const label = map[posture.posture] ?? posture.posture;
                  setPostureText(
                    `${motion.message} · 姿态=${label}${posture.stdDev !== undefined ? `（抖动 ${posture.stdDev}）` : ''}`,
                  );
                })
                .finally(() => setPostureTesting(false));
            }}
          />
        </View>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          硬件协处理器计步 + 显著运动触发（后台绝不轮询加速度计省电）；音频路由：
          {snapshot.device.audioOutput} · 久坐 {snapshot.motion?.sedentaryMinutes ?? 0} 分钟
        </Text>
        {postureText ? (
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>{postureText}</Text>
        ) : null}
      </SurfaceBlock>

      {/* Proactive Perception Brain Observability Console */}
      <SectionHeading>主动感知大脑控制台</SectionHeading>
      <SurfaceBlock style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <StatusDot
              tone={
                brainData?.usage.proactivePaused
                  ? 'danger'
                  : shadowMode
                    ? 'warn'
                    : 'ok'
              }
            />
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              {shadowMode ? 'Shadow 观察模式（静默记录）' : '实时 Agent 大脑运行中'}
            </Text>
          </View>
          <TextButton
            label={brainLoading ? '刷新中…' : '刷新'}
            disabled={brainLoading}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void refreshBrainConsole();
            }}
          />
        </View>

        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          {brainData
            ? `今日大脑算力 ¥${brainData.usage.proactiveCostCny.toFixed(3)} / ¥${brainData.usage.proactiveBudgetCny.toFixed(2)}（${brainData.usage.proactivePercentUsed}%） · 打扰 ${brainData.budget.interruptions}/${brainData.budget.limit} · 主动建议审批 ${brainData.budget.proactiveDraftApprovals}/${brainData.budget.draftApprovalLimit}`
            : '端侧仅上报脱敏原子信号（零验证码），由云端大脑跨维度自主判断是否值得协助。'}
        </Text>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 4,
            borderTopWidth: 1,
            borderTopColor: palette.borderSubtle,
            gap: 12,
          }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              Shadow 观察模式
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              开启后大脑正常思考并记录完整推理链，但绝不推送打扰也不改动数据。
            </Text>
          </View>
          <SpecSwitch
            value={shadowMode}
            onChange={(next) => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setShadowMode(next);
              showToast(next ? '已开启 Shadow 观察模式' : '已切回实时主动触达');
            }}
          />
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <TextButton
            label={probeBusy ? '大脑正在综合思考…' : '立即唤醒大脑思考'}
            disabled={probeBusy}
            onPress={() => void handleBrainProbe()}
          />
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            本地信号：{snapshot.localSignals?.recentNotices?.length ?? 0} 条通知 ·{' '}
            {snapshot.localSignals?.missedCalls?.length ?? 0} 未接 ·{' '}
            {snapshot.localSignals?.recentShares?.length ?? 0} 分享
          </Text>
        </View>

        {probeResult?.run ? (
          <View
            style={{
              padding: 10,
              borderRadius: 10,
              backgroundColor: palette.bgCanvas,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
              gap: 4,
            }}>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.accentPrimary }}>
              实时探测结果 · {probeResult.run.action}（置信 {Math.round(probeResult.run.confidence * 100)}% ·{' '}
              {probeResult.run.elapsedMs}ms）
            </Text>
            <Text style={[Typography.caption, { color: palette.textPrimary }]}>
              推理：{restorePII(probeResult.run.reasoning)}
            </Text>
            {probeResult.run.message ? (
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                拟输出：{restorePII(probeResult.run.message)}
              </Text>
            ) : null}
            <Text style={[Typography.caption, { color: palette.textTertiary }]}>
              主题：{probeResult.run.dedupTopic ?? '-'} · 工具：
              {probeResult.run.toolsUsed.length > 0 ? probeResult.run.toolsUsed.join('、') : '无'}
            </Text>
          </View>
        ) : null}

        {brainData && brainData.runs.length > 0 ? (
          <View style={{ gap: 6, paddingTop: 4, borderTopWidth: 1, borderTopColor: palette.borderSubtle }}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textSecondary }}>
              近期思考记录（点击展开推理过程）
            </Text>
            {brainData.runs.slice(0, 6).map((run) => {
              const expanded = expandedRunId === run.id;
              return (
                <Pressable
                  key={run.id}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setExpandedRunId(expanded ? null : run.id);
                  }}
                  style={{
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 8,
                    backgroundColor: palette.bgCanvas,
                    borderWidth: 1,
                    borderColor: palette.borderSubtle,
                    gap: 3,
                  }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 12.5, fontWeight: '600', color: palette.textPrimary, flex: 1 }}>
                      [{run.action}] {run.title ? restorePII(run.title) : run.triggerKind}
                    </Text>
                    <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                      {Math.round(run.confidence * 100)}% · {run.outcome}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={expanded ? undefined : 1}
                    style={[Typography.caption, { color: palette.textSecondary }]}>
                    {restorePII(run.reasoning)}
                  </Text>
                  {expanded ? (
                    <View style={{ gap: 2, marginTop: 2 }}>
                      {run.message ? (
                        <Text style={[Typography.caption, { color: palette.textPrimary }]}>
                          内容：{restorePII(run.message)}
                        </Text>
                      ) : null}
                      <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                        触发：{run.triggerSummary}
                      </Text>
                      <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                        工具：{run.toolsUsed.length > 0 ? run.toolsUsed.join('、') : '未调用'} · 主题：
                        {run.dedupTopic ?? '-'} · {run.elapsedMs}ms · ¥{run.estimatedCostCny.toFixed(4)}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </SurfaceBlock>

      <View>
        {PRIMARY_TOGGLES.map((item) => (
          <ListRow
            key={item.key}
            title={item.label}
            description={item.description}
            right={
              <SpecSwitch
                value={Boolean(settings[item.key])}
                accessibilityLabel={item.label}
                onChange={(value) => void toggle(item.key, value)}
              />
            }
          />
        ))}
        <ListRow
          last
          title="隐身模式"
          description="暂停所有传感器上报与主动提醒"
          right={
            <SpecSwitch
              value={settings.hiddenMode}
              accessibilityLabel="隐身模式"
              onChange={(hiddenMode) => setSettings({ hiddenMode })}
            />
          }
        />
      </View>

      <SectionHeading>更多感知</SectionHeading>
      <View>
        {SECONDARY_TOGGLES.map((item, index) => (
          <ListRow
            key={item.key}
            last={index === SECONDARY_TOGGLES.length - 1}
            title={item.label}
            description={item.description}
            right={
              <SpecSwitch
                value={Boolean(settings[item.key])}
                accessibilityLabel={item.label}
                onChange={(value) => void toggle(item.key, value)}
              />
            }
          />
        ))}
      </View>

      <SurfaceBlock>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>当前上下文</Text>
        <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 4 }]}>
          {snapshot.location?.city ?? '未知'} · {snapshot.location?.placeTag ?? 'unknown'} ·{' '}
          {snapshot.motion?.currentActivity ?? 'unknown'} · 步数 {snapshot.motion?.todaySteps ?? 0}
        </Text>
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
          电量{' '}
          {snapshot.device.batteryLevel === undefined
            ? '未知'
            : `${Math.round(snapshot.device.batteryLevel * 100)}%`}
          {' · '}网络 {snapshot.device.networkType} · 最近决策 Tier {decisions[0]?.tier ?? '—'}
        </Text>
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
          当前精度：{precisionLabel}
        </Text>
      </SurfaceBlock>

      <SectionHeading>真实设备同步</SectionHeading>
      <View>
        <ListRow
          title="同步电量 / 网络 / 位置 / 日历"
          onPress={async () => {
            const result = await syncDeviceSnapshot();
            Alert.alert(result.ok ? '设备状态已同步' : '无法同步', result.message);
          }}
          right={<Text style={[Typography.caption, { color: palette.accentPrimary }]}>同步</Text>}
        />
        <ListRow
          title="检测剪贴板单号"
          onPress={async () => {
            const match = await readClipboardSignal();
            Alert.alert('剪贴板检测', match ? `识别到单号：${match}` : '未匹配到航班号或快递单号');
          }}
          right={<Text style={[Typography.caption, { color: palette.accentPrimary }]}>检测</Text>}
        />
        <ListRow
          last
          title="模拟云端设备调用（语音简报）"
          onPress={async () => {
            const result = await simulateDeviceToolCall('device.speak_briefing', {
              text: '今天 3 场会议，2 个包裹在途。',
            });
            Alert.alert('设备工具调用', result.message);
          }}
          right={<Text style={[Typography.caption, { color: palette.accentPrimary }]}>运行</Text>}
        />
      </View>

      <SectionHeading>位置与本地生活</SectionHeading>
      <SurfaceBlock>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          当前：{snapshot.location?.placeName ?? '未知'}
          {snapshot.location?.city ? ` · ${snapshot.location.city}` : ''}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6, marginTop: 8 }}>
          {['咖啡', '餐饮', '超市', '药店'].map((keyword) => (
            <TextButton
              key={keyword}
              label={amapBusy === keyword ? '查询中…' : `附近${keyword}`}
              onPress={() => void probeNearby(keyword)}
            />
          ))}
          <TextButton
            label={amapBusy === 'weather' ? '查询中…' : '本地天气'}
            onPress={() => void probeWeather()}
          />
        </View>
        {nearby.length > 0 ? (
          <View style={{ marginTop: 8, gap: 4 }}>
            {nearby.map((place) => (
              <View key={place.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[Typography.caption, { flex: 1, color: palette.textPrimary }]} numberOfLines={1}>
                  {place.name}
                </Text>
                <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                  {place.distance >= 1000 ? `${(place.distance / 1000).toFixed(1)}km` : `${Math.round(place.distance)}m`}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </SurfaceBlock>

      <SectionHeading>地理围栏</SectionHeading>
      <View>
        <ListRow
          title="围栏由系统后台唤醒，不持续定位"
          description="需要「始终允许」定位权限"
          right={<Text style={[Typography.caption, { color: palette.textTertiary }]}>同步</Text>}
          onPress={async () => {
            const result = await syncGeofencesToSystem();
            Alert.alert(result.ok ? '已同步' : '同步失败', result.message);
          }}
        />
        {fences.map((fence, index) => (
          <ListRow
            key={fence.id}
            last={index === fences.length - 1}
            title={fence.label}
            description={`${fence.tag} · ${fence.radius} 米`}
            right={<TextButton label="删除" tone="danger" onPress={() => void removeFence(fence.id)} />}
          />
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6, paddingVertical: 10 }}>
          {([
            { tag: 'home', label: '家' },
            { tag: 'office', label: '公司' },
            { tag: 'gym', label: '健身房' },
            { tag: 'supermarket', label: '常去超市' },
          ] as const).map((item) => (
            <TextButton
              key={item.tag}
              label={fenceBusy === item.tag ? '定位中…' : `设为${item.label}`}
              onPress={() => void addFence(item.tag, item.label)}
            />
          ))}
        </View>
      </View>

      <SectionHeading>NFC 标签</SectionHeading>
      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusDot tone={nfcState === 'supported' ? 'ok' : nfcState === 'unsupported' ? 'danger' : 'warn'} />
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              {nfcState === 'supported' ? '可用' : nfcState === 'disabled' ? 'NFC 未开启' : '不支持'}
            </Text>
          </View>
          <TextButton
            label={reading ? '等待贴近…' : nfcState === 'disabled' ? '去开启 NFC' : '读取标签'}
            onPress={() => void readNfc()}
          />
        </View>
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 6 }]}>
          读取已写入文字的标签，触发对应的场景流程。
        </Text>
      </SurfaceBlock>

      <SectionHeading>传感器调试面板</SectionHeading>
      <SurfaceBlock>
        {groups.map((group) => (
          <View key={group} style={{ marginBottom: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary, marginBottom: 4 }}>
              {group}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 }}>
              {scenarios
                .filter((scenario) => scenario.group === group)
                .map((scenario) => (
                  <TextButton
                    key={scenario.id}
                    label={scenario.label}
                    onPress={() => {
                      const decision = simulateScenario(scenario);
                      void deliverProactiveMessage({ decision, source: scenario.group }).then((delivered) => {
                        Alert.alert(
                          delivered ? decision.title ?? '主动提醒' : '静默处理',
                          delivered
                            ? `${decision.body ?? ''}\n\n已插入对话流 · Tier ${decision.tier}`
                            : `未触达：${decision.reason ?? 'Tier 0'}`,
                        );
                      });
                    }}
                  />
                ))}
            </View>
          </View>
        ))}
      </SurfaceBlock>

      <SectionHeading>Android Dev 工具箱</SectionHeading>
      <View>
        {[
          {
            title: '读取明天日程',
            run: async () => {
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
            },
          },
          {
            title: '创建带 2 个提醒的测试日程',
            run: async () => {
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
            },
          },
          {
            title: '设置 1 分钟后的系统闹钟',
            run: async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-alarm-${Date.now()}`,
                tool: 'device.set_alarm_or_timer',
                args: { mode: 'timer', durationSec: 60, label: 'Muse 一分钟测试' },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('系统闹钟', result.message);
            },
          },
          {
            title: '检查短信 / 拨号权限',
            run: async () => {
              const state = await getTelephonyPermissionState();
              Alert.alert(
                '短信与拨号权限',
                `短信（SEND_SMS）：${state.sms ? '已授予' : '未授予 → 将改为打开短信界面预填'}\n` +
                  `拨号（CALL_PHONE）：${state.call ? '已授予' : '未授予 → 将改为打开拨号盘预填'}`,
              );
            },
          },
          {
            title: '读取今日使用时长摘要',
            run: async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-usage-${Date.now()}`,
                tool: 'device.get_usage_summary',
                args: { range: 'today' },
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('使用时长', result.message);
            },
          },
          {
            title: '测试读取当前 UI 树',
            run: async () => {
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
            },
          },
          {
            title: '检查无障碍 / 通知 / 使用统计权限',
            run: async () => {
              const result = await dispatchDeviceTool({
                callId: `dev-perm-${Date.now()}`,
                tool: 'device.android_permission_status',
                args: {},
                requiresUserConfirm: false,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              });
              Alert.alert('原生权限状态', result.message);
            },
          },
        ].map((item, index, list) => (
          <ListRow
            key={item.title}
            last={index === list.length - 1}
            title={item.title}
            onPress={() => void item.run()}
            right={<Text style={[Typography.caption, { color: palette.accentPrimary }]}>运行</Text>}
          />
        ))}
      </View>
    </SpecPage>
  );
}
