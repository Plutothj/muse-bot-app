import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { AlertTriangle, ChevronRight, ShieldCheck, Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { PermissionIcon } from '@/src/components/permissions/PermissionIcon';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  ListRow,
  PrimaryButton,
  ProgressBar,
  SecondaryButton,
  SectionHeading,
  SpecPage,
  SurfaceBlock,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  getAssistantRoleState,
  getWakeWordState,
  requestAssistantRole,
  startWakeWordListener,
  stopWakeWordListener,
} from '@/src/services/device/nativeAgent';
import {
  PERMISSION_CATALOG,
  TIER_META,
  inspectAllPermissions,
  isPermissionUsable,
  openLocationSourceSettings,
  permissionsByTier,
  verifyPermissionLive,
  type PermissionCheckResult,
  type PermissionKey,
  type PermissionLiveProof,
  type PermissionStatus,
  type PermissionTier,
} from '@/src/services/permissions/orchestrator';
import { showToast } from '@/src/services/toast';

const TIERS: PermissionTier[] = ['essential', 'context', 'advanced'];

/**
 * Android 权限矩阵 — grouped by priority (基础触达 / 生活感知 / 深度控机),
 * with 5-state badges, a step-by-step setup wizard, and Pre-Permission Primer
 * guidance on every tap.
 */
export default function AndroidPermissionsScreen() {
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const [checks, setChecks] = useState<Record<PermissionKey, PermissionCheckResult> | null>(null);
  const [wakeBusy, setWakeBusy] = useState(false);
  const [wake, setWake] = useState<{ running: boolean; hasModel: boolean; error?: string | null }>({
    running: false,
    hasModel: false,
  });
  const [assistantRole, setAssistantRole] = useState<boolean>(false);
  const [assistantHint, setAssistantHint] = useState<string | null>(null);
  const [proofs, setProofs] = useState<Partial<Record<PermissionKey, PermissionLiveProof>>>({});
  const [verifyingAll, setVerifyingAll] = useState(false);

  const refresh = useCallback(async () => {
    const [nextChecks, wakeState, role] = await Promise.all([
      inspectAllPermissions(),
      Platform.OS === 'android'
        ? getWakeWordState()
        : Promise.resolve({ running: false, hasModel: false, error: null }),
      Platform.OS === 'android' ? getAssistantRoleState() : Promise.resolve(false),
    ]);
    setChecks(nextChecks);
    setWake(wakeState);
    setAssistantRole(role);
    if (role) setAssistantHint(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // Returning from Android Settings / RoleManager updates every row cleanly.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  function openPrimer(key: PermissionKey) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    sheets.openPermissionPrimer(key, {
      onResolved: () => {
        void refresh();
      },
    });
  }

  async function runVerifyAll() {
    if (verifyingAll) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setVerifyingAll(true);
    try {
      const results = await Promise.all(
        PERMISSION_CATALOG.map((item) => verifyPermissionLive(item.key)),
      );
      const next: Partial<Record<PermissionKey, PermissionLiveProof>> = {};
      let okCount = 0;
      for (const res of results) {
        next[res.key] = res;
        if (res.ok) okCount += 1;
      }
      setProofs(next);
      await refresh();
      showToast(`实测完成：${okCount}/${results.length} 项权限已实时读到系统数据`);
    } finally {
      setVerifyingAll(false);
    }
  }

  function startWizard() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    sheets.openPermissionWizard({
      onChange: () => {
        void refresh();
      },
    });
  }

  async function toggleWakeWord() {
    if (wakeBusy) return;
    setWakeBusy(true);
    try {
      if (wake.running) {
        await stopWakeWordListener();
        await new Promise((resolve) => setTimeout(resolve, 250));
        setWake(await getWakeWordState());
        showToast('已关闭唤醒词监听');
        return;
      }

      // Check microphone first through our unified Primer instead of a dead Alert.
      const micCheck = checks?.microphone;
      if (micCheck && !isPermissionUsable(micCheck.status)) {
        sheets.openPermissionPrimer('microphone', {
          reasonOverride: '开启唤醒词需要先授予麦克风权限，仅用于本地语音能量或离线关键词识别。',
          onResolved: () => {
            void refresh();
          },
        });
        return;
      }

      const started = await startWakeWordListener();
      // Give Android's foreground service a short beat to commit onStartCommand.
      await new Promise((resolve) => setTimeout(resolve, 450));
      const nextWake = await getWakeWordState();
      setWake(nextWake);

      if (!started || (!nextWake.running && nextWake.error)) {
        showToast(nextWake.error ?? '未能启动唤醒词，请确认麦克风未被其他应用占用');
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast('唤醒词监听已开启');
      }
    } finally {
      setWakeBusy(false);
    }
  }

  async function configureAssistantRole() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setAssistantHint(
      '请在系统对话框中选择「Muse」；若列表未出现 Muse，请进入「设置 → 应用 → 默认应用 → 数字助理」选择。',
    );
    await requestAssistantRole();
    // State will also refresh on AppState active once the RoleManager dialog dismisses.
    setTimeout(() => {
      void getAssistantRoleState().then((held) => {
        setAssistantRole(held);
        if (held) {
          setAssistantHint(null);
          showToast('已将 Muse 设为默认数字助理');
        }
      });
    }, 600);
  }

  const allValues = checks ? Object.values(checks) : [];
  const total = PERMISSION_CATALOG.length;
  const usableCount = allValues.filter((item) => isPermissionUsable(item.status)).length;
  const essentialItems = permissionsByTier('essential');
  const essentialReady = essentialItems.filter((meta) =>
    checks ? isPermissionUsable(checks[meta.key].status) : false,
  ).length;
  const locationServicesOff = checks?.location?.meta?.servicesEnabled === false;
  const locationPartial = checks?.location?.status === 'partial';

  function statusVisual(status: PermissionStatus) {
    if (status === 'granted') {
      return { bg: palette.statusOkSoft, fg: palette.statusRunning };
    }
    if (status === 'partial') {
      return { bg: palette.statusWarnSoft, fg: palette.statusWarning };
    }
    if (status === 'blocked') {
      return { bg: palette.statusWarnSoft, fg: palette.statusDanger };
    }
    if (status === 'unavailable' || status === 'unknown') {
      return { bg: palette.bgSubtle, fg: palette.textSecondary };
    }
    return { bg: palette.accentSoft, fg: palette.accentPrimary };
  }

  return (
    <SpecPage header={{ left: 'back', title: '系统权限中心' }}>
      {Platform.OS !== 'android' ? (
        <SurfaceBlock style={{ gap: 6 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textPrimary }}>
            当前为 {Platform.OS === 'web' ? 'Web 预览' : 'iOS'} 环境
          </Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            无障碍自动化、通知使用权、运动健康传感器、应用使用时长与后台保活为 Android 专属能力；请在 Android 真机开发版中配置并测试完整体验。
          </Text>
        </SurfaceBlock>
      ) : null}

      {/* Hero summary card */}
      <SurfaceBlock style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              backgroundColor: palette.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <ShieldCheck size={20} color={palette.accentPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15.5, fontWeight: '700', color: palette.textPrimary }}>
              基础必开 {essentialReady}/{essentialItems.length} · 全部已开 {usableCount}/{total}
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
              点击任意一项先查看用途与隐私承诺，再决定是否授权
            </Text>
          </View>
        </View>

        <ProgressBar progress={(usableCount / total) * 100} />

        {Platform.OS === 'android' ? (
          <View style={{ gap: 8 }}>
            <PrimaryButton
              label={essentialReady < essentialItems.length ? '分步向导：补齐核心权限' : '打开分步配置向导'}
              onPress={startWizard}
            />
            <SecondaryButton
              label={verifyingAll ? '正在实测系统数据…' : '一键实测验真（实时读取系统数据）'}
              disabled={verifyingAll}
              onPress={() => void runVerifyAll()}
            />
          </View>
        ) : null}
      </SurfaceBlock>

      {/* Unbound special service warning */}
      {checks?.accessibility?.status === 'partial' ||
      checks?.notification_listener?.status === 'partial' ? (
        <View
          style={[
            styles.alertBanner,
            { backgroundColor: palette.statusWarnSoft, borderColor: palette.statusWarning },
          ]}>
          <AlertTriangle size={18} color={palette.statusWarning} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              检测到系统开关已开但后台服务未连接
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              {checks?.accessibility?.status === 'partial'
                ? '「无障碍自动化」系统开关虽开但服务实例为 null；'
                : ''}
              {checks?.notification_listener?.status === 'partial'
                ? '「通知使用权」监听器尚未绑定；'
                : ''}
              请点下方对应权限，先关闭系统开关再重新打开一次即可恢复连接。
            </Text>
          </View>
        </View>
      ) : null}

      {/* Location master switch warning */}
      {locationServicesOff ? (
        <Pressable
          onPress={() => void openLocationSourceSettings()}
          style={[
            styles.alertBanner,
            { backgroundColor: palette.statusWarnSoft, borderColor: palette.statusWarning },
          ]}>
          <AlertTriangle size={18} color={palette.statusWarning} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              系统「位置信息」总开关已关闭
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              点击前往系统定位设置打开总开关，否则所有定位和围栏功能都无法获取坐标。
            </Text>
          </View>
          <ChevronRight size={16} color={palette.statusWarning} />
        </Pressable>
      ) : null}

      {/* Foreground-only location upgrade nudge */}
      {!locationServicesOff && locationPartial ? (
        <Pressable
          onPress={() =>
            sheets.openPermissionPrimer('location', {
              focusBackgroundLocation: true,
              onResolved: () => void refresh(),
            })
          }
          style={[
            styles.alertBanner,
            { backgroundColor: palette.accentSoft, borderColor: palette.accentPrimary },
          ]}>
          <Sparkles size={17} color={palette.accentPrimary} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
              位置目前为「仅使用时允许」
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              前台定位已可用；升级为「始终允许」即可开启离家降雨、到家提醒与位置变化主动感知。
            </Text>
          </View>
          <ChevronRight size={16} color={palette.accentPrimary} />
        </Pressable>
      ) : null}

      {/* Three priority tiers */}
      {TIERS.map((tier) => {
        const meta = TIER_META[tier];
        const items = permissionsByTier(tier);
        return (
          <View key={tier} style={{ gap: 6 }}>
            <View style={styles.tierHeader}>
              <View style={{ flex: 1 }}>
                <SectionHeading>{meta.title}</SectionHeading>
                <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                  {meta.subtitle}
                </Text>
              </View>
              <View style={[styles.tierBadge, { backgroundColor: palette.bgSubtle }]}>
                <Text style={{ fontSize: 11, fontWeight: '600', color: palette.textSecondary }}>
                  {meta.badge}
                </Text>
              </View>
            </View>

            <View>
              {items.map((permission, idx) => {
                const check = checks?.[permission.key];
                const proof = proofs[permission.key];
                const status = check?.status ?? 'denied';
                const badgeText =
                  check?.badge ?? (permission.kind === 'runtime' ? '去开启' : '查看指引');
                const visual = statusVisual(status);

                return (
                  <ListRow
                    key={permission.key}
                    last={idx === items.length - 1}
                    onPress={() => openPrimer(permission.key)}
                    right={
                      <View style={styles.rowRight}>
                        <View style={[styles.statusPill, { backgroundColor: visual.bg }]}>
                          <Text style={{ fontSize: 11.5, fontWeight: '600', color: visual.fg }}>
                            {badgeText}
                          </Text>
                        </View>
                        <ChevronRight size={15} color={palette.textTertiary} />
                      </View>
                    }>
                    <View style={styles.rowBody}>
                      <PermissionIcon name={permission.icon} tier={permission.tier} />
                      <View style={{ flex: 1 }}>
                        <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>
                          {permission.title}
                        </Text>
                        <Text
                          style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}
                          numberOfLines={2}>
                          {check?.detail && (status === 'partial' || status === 'blocked' || status === 'unavailable' || status === 'unknown')
                            ? check.detail
                            : permission.description}
                        </Text>
                        {proof ? (
                          <Text
                            style={{
                              fontSize: 11.5,
                              marginTop: 4,
                              fontWeight: '600',
                              color: proof.ok ? palette.statusRunning : palette.statusWarning,
                            }}
                            numberOfLines={2}>
                            {proof.ok ? '✓ 实测：' : '⚠ 实测：'}
                            {proof.summary}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </ListRow>
                );
              })}
            </View>
          </View>
        );
      })}

      {/* System voice entries */}
      {Platform.OS === 'android' ? (
        <View style={{ gap: 6 }}>
          <SectionHeading>系统级语音入口</SectionHeading>
          <View>
            <ListRow
              title="离线唤醒词"
              description={
                wake.hasModel
                  ? '说出唤醒词即可直接唤起语音界面，全程在本机识别。'
                  : '未检测到离线唤醒模型，开启后仅运行本机语音能量检测。'
              }
              right={
                <TextButton
                  label={wakeBusy ? '切换中…' : wake.running ? '关闭' : '开启'}
                  tone={wake.running ? 'muted' : 'accent'}
                  disabled={wakeBusy}
                  onPress={() => void toggleWakeWord()}
                />
              }
            />
            {wake.error ? (
              <Text style={[Typography.caption, { color: palette.statusDanger, marginBottom: 6 }]}>
                {wake.error}
              </Text>
            ) : null}
            <ListRow
              last
              title="设为系统默认数字助理"
              description={
                assistantRole
                  ? '已设为默认助理：长按 Home / 电源键即可唤起 Muse 语音。'
                  : '设为默认助理后，可在任意界面长按电源键唤起 Muse。'
              }
              right={
                <TextButton
                  label={assistantRole ? '已生效' : '去设置'}
                  tone={assistantRole ? 'muted' : 'accent'}
                  onPress={() => void configureAssistantRole()}
                />
              }
            />
            {assistantHint ? (
              <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 4 }]}>
                {assistantHint}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </SpecPage>
  );
}

const styles = StyleSheet.create({
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tierHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  tierBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    marginTop: 2,
  },
  rowBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
  },
});
