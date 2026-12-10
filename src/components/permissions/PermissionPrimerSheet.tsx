import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  LockOpen,
  ShieldCheck,
} from 'lucide-react-native';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { PermissionIcon } from '@/src/components/permissions/PermissionIcon';
import {
  PrimaryButton,
  SecondaryButton,
  SurfaceBlock,
  TextButton,
  Typography,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  PERMISSION_BY_KEY,
  inspectPermission,
  isPermissionUsable,
  normalizePermissionKey,
  openAppDetailsSettings,
  openLocationSourceSettings,
  openPermissionSystemSettings,
  requestBackgroundLocationUpgrade,
  requestPermission,
  verifyPermissionLive,
  type LegacyPermissionKey,
  type PermissionCheckResult,
  type PermissionKey,
  type PermissionLiveProof,
} from '@/src/services/permissions/orchestrator';
import { showToast } from '@/src/services/toast';

export type PermissionPrimerOptions = {
  /** Custom context message (e.g. why a specific feature needs this permission right now). */
  reasonOverride?: string;
  /** When true on `location`, highlights upgrading foreground → Always Allow. */
  focusBackgroundLocation?: boolean;
  /** Invoked when the permission becomes usable or changes state. */
  onResolved?: (result: PermissionCheckResult) => void;
};

export type PermissionPrimerHandle = {
  open: (key: LegacyPermissionKey, options?: PermissionPrimerOptions) => void;
  close: () => void;
};

/**
 * Pre-Permission Primer BottomSheet.
 *
 * Implements the app's privacy & UX contract:
 *  - Explains *why* Muse needs the grant and what stays private BEFORE asking the OS;
 *  - Walks the user through 1-2-3 steps for Android special accesses & restricted settings;
 *  - Re-checks automatically on AppState active without stacking lagging Alert dialogs;
 *  - Never gets stuck when the user returns without granting.
 */
export const PermissionPrimerSheet = forwardRef<PermissionPrimerHandle>(
  function PermissionPrimerSheet(_props, ref) {
    const palette = useSpecPalette();
    const modalRef = useRef<BottomSheetModal>(null);
    const [activeKey, setActiveKey] = useState<PermissionKey | null>(null);
    const [options, setOptions] = useState<PermissionPrimerOptions>({});
    const [check, setCheck] = useState<PermissionCheckResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [proof, setProof] = useState<PermissionLiveProof | null>(null);
    const [awaitingReturn, setAwaitingReturn] = useState(false);
    const [feedback, setFeedback] = useState<{
      tone: 'ok' | 'warn' | 'info';
      text: string;
    } | null>(null);
    const isOpenRef = useRef(false);

    const refresh = useCallback(
      async (key: PermissionKey, notifyIfGranted = false) => {
        const next = await inspectPermission(key);
        setCheck(next);
        if (notifyIfGranted && isPermissionUsable(next.status)) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setFeedback({
            tone: 'ok',
            text:
              next.status === 'granted'
                ? '授权已生效，可以继续使用了'
                : `已开启（${next.badge}）`,
          });
          options.onResolved?.(next);
        }
        return next;
      },
      [options],
    );

    useImperativeHandle(
      ref,
      () => ({
        open: (rawKey, nextOptions = {}) => {
          const key = normalizePermissionKey(rawKey);
          setActiveKey(key);
          setOptions(nextOptions);
          setFeedback(null);
          setProof(null);
          setVerifying(false);
          setAwaitingReturn(false);
          setBusy(false);
          isOpenRef.current = true;
          void inspectPermission(key).then((result) => setCheck(result));
          modalRef.current?.present();
        },
        close: () => {
          isOpenRef.current = false;
          modalRef.current?.dismiss();
        },
      }),
      [],
    );

    // Re-check cleanly whenever the user comes back from Android Settings.
    useEffect(() => {
      if (!activeKey) return;
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active' || !isOpenRef.current) return;
        const wasWaiting = awaitingReturn;
        setAwaitingReturn(false);
        void inspectPermission(activeKey).then((next) => {
          setCheck(next);
          if (isPermissionUsable(next.status)) {
            if (wasWaiting) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              showToast(`${PERMISSION_BY_KEY[activeKey].shortTitle}已开启`);
            }
            setFeedback({
              tone: 'ok',
              text:
                next.status === 'granted'
                  ? '已检测到系统授权生效'
                  : `当前状态：${next.badge}`,
            });
            options.onResolved?.(next);
          } else if (wasWaiting) {
            setFeedback({
              tone: 'warn',
              text: '暂未检测到授权生效，可核对下方操作步骤后再试，或先稍后处理。',
            });
          }
        });
      });
      return () => sub.remove();
    }, [activeKey, awaitingReturn, options]);

    const meta = activeKey ? PERMISSION_BY_KEY[activeKey] : null;

    async function handlePrimaryAction() {
      if (!activeKey || !meta || busy) return;
      setBusy(true);
      setFeedback(null);
      try {
        // Location foreground granted, user wants Always Allow upgrade
        if (
          activeKey === 'location' &&
          check?.status === 'partial' &&
          check.meta?.foreground &&
          !check.meta?.background
        ) {
          setAwaitingReturn(true);
          const outcome = await requestBackgroundLocationUpgrade();
          setCheck(outcome.result);
          if (outcome.ok) {
            setAwaitingReturn(false);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showToast('已升级为「始终允许」定位');
            setFeedback({ tone: 'ok', text: outcome.message ?? '后台定位与地理围栏已开启' });
            options.onResolved?.(outcome.result);
          } else if (!outcome.openedSettings) {
            setAwaitingReturn(false);
            setFeedback({
              tone: 'info',
              text: outcome.message ?? '未修改后台定位，前台精准定位仍可正常使用。',
            });
          }
          return;
        }

        // Already permanently blocked or special settings: open settings directly
        if (
          check?.status === 'blocked' ||
          meta.kind === 'settings'
        ) {
          setAwaitingReturn(true);
          const opened = await openPermissionSystemSettings(activeKey);
          if (!opened) {
            setAwaitingReturn(false);
            setFeedback({
              tone: 'warn',
              text: '未能自动跳转系统页面，请手动打开手机「设置 → 应用 → Muse」进行配置。',
            });
          } else {
            // Some ROM intents settle after return; check immediately too.
            await refresh(activeKey, true);
          }
          return;
        }

        // Standard runtime grant
        const outcome = await requestPermission(activeKey);
        setCheck(outcome.result);
        if (outcome.ok) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast(`${meta.shortTitle}已开启`);
          setFeedback({
            tone: 'ok',
            text:
              activeKey === 'location' && outcome.status === 'partial'
                ? '前台精准定位已开启！若需离家/到家自动提醒，可继续升级「始终允许」。'
                : '授权成功，功能已立即生效。',
          });
          options.onResolved?.(outcome.result);
        } else if (outcome.needsSettingsRedirect) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          setFeedback({
            tone: 'warn',
            text: '系统已禁止重复弹窗，请点击下方「前往系统设置开启」手动打开开关。',
          });
        } else if (outcome.userDeclined) {
          setFeedback({
            tone: 'info',
            text: '你选择了暂不开启，随时可以回来重新授权。',
          });
        } else if (outcome.message) {
          setFeedback({ tone: 'warn', text: outcome.message });
        }
      } finally {
        setBusy(false);
      }
    }

    async function handleOpenAppDetails() {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setAwaitingReturn(true);
      await openAppDetailsSettings();
    }

    async function handleOpenLocationSwitch() {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setAwaitingReturn(true);
      await openLocationSourceSettings();
    }

    async function handleVerifyLive() {
      if (!activeKey || verifying) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setVerifying(true);
      try {
        const res = await verifyPermissionLive(activeKey);
        setProof(res);
        await refresh(activeKey, false);
        showToast(res.ok ? '实时读取验证通过' : '暂未读到有效系统数据');
      } finally {
        setVerifying(false);
      }
    }

    const status = check?.status ?? 'denied';
    const isGranted = status === 'granted';
    const isPartial = status === 'partial';
    const isBlocked = status === 'blocked';
    const isUnavailable = status === 'unavailable';
    const showSteps =
      Boolean(meta?.settingsSteps?.length) &&
      (meta?.kind === 'settings' ||
        isBlocked ||
        (activeKey === 'location' && (isPartial || options.focusBackgroundLocation)));

    const pillBg = isGranted
      ? palette.statusOkSoft
      : isPartial || isBlocked
        ? palette.statusWarnSoft
        : palette.bgSubtle;
    const pillText = isGranted
      ? palette.statusRunning
      : isPartial || isBlocked
        ? palette.statusWarning
        : palette.textSecondary;

    let primaryLabel = '立即开启';
    if (busy) {
      primaryLabel = '处理中…';
    } else if (activeKey === 'location' && isPartial) {
      primaryLabel = '升级为「始终允许」';
    } else if (isBlocked) {
      primaryLabel = '前往系统设置开启';
    } else if (meta?.kind === 'settings') {
      primaryLabel = '前往系统页面开启';
    }

    return (
      <BottomSheetModal
        ref={modalRef}
        snapPoints={['72%', '92%']}
        enableDynamicSizing={false}
        onDismiss={() => {
          isOpenRef.current = false;
          setAwaitingReturn(false);
        }}
        backdropComponent={(props) => (
          <BottomSheetBackdrop
            {...props}
            appearsOnIndex={0}
            disappearsOnIndex={-1}
            opacity={0.44}
            pressBehavior="close"
          />
        )}
        backgroundStyle={sheetBackground(palette)}
        handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}>
        {meta ? (
          <BottomSheetScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}>
            {/* Header */}
            <View style={styles.headerRow}>
              <PermissionIcon name={meta.icon} tier={meta.tier} size={22} boxSize={44} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>
                  {meta.title}
                </Text>
                <View style={styles.pillRow}>
                  <View style={[styles.pill, { backgroundColor: pillBg }]}>
                    <Text style={{ fontSize: 11.5, fontWeight: '600', color: pillText }}>
                      {check?.badge ?? '检测中…'}
                    </Text>
                  </View>
                  {meta.kind === 'settings' ? (
                    <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>
                      需在系统页切换开关
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>

            {/* Location master switch off warning */}
            {activeKey === 'location' && check?.meta?.servicesEnabled === false ? (
              <View
                style={[
                  styles.banner,
                  { backgroundColor: palette.statusWarnSoft, borderColor: palette.statusWarning },
                ]}>
                <AlertTriangle size={16} color={palette.statusWarning} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>
                    手机「位置信息」系统总开关已关闭
                  </Text>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    即使给 Muse 授了权，总开关关闭时系统仍无法定位。
                  </Text>
                  <TextButton
                    label="打开系统位置总开关 →"
                    onPress={() => void handleOpenLocationSwitch()}
                  />
                </View>
              </View>
            ) : null}

            {/* Live verification proof */}
            {proof ? (
              <View
                style={[
                  styles.banner,
                  {
                    backgroundColor: proof.ok ? palette.statusOkSoft : palette.statusWarnSoft,
                    borderColor: proof.ok ? palette.statusRunning : palette.statusWarning,
                  },
                ]}>
                <CheckCircle2
                  size={16}
                  color={proof.ok ? palette.statusRunning : palette.statusWarning}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.textPrimary }}>
                    {proof.ok ? '实测读取通过（非假状态）' : '实测未读到有效系统数据'}
                  </Text>
                  <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.textPrimary }}>
                    {proof.summary}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Live feedback */}
            {feedback ? (
              <View
                style={[
                  styles.banner,
                  {
                    backgroundColor:
                      feedback.tone === 'ok'
                        ? palette.statusOkSoft
                        : feedback.tone === 'warn'
                          ? palette.statusWarnSoft
                          : palette.accentSoft,
                    borderColor:
                      feedback.tone === 'ok'
                        ? palette.statusRunning
                        : feedback.tone === 'warn'
                          ? palette.statusWarning
                          : palette.accentPrimary,
                  },
                ]}>
                <CheckCircle2
                  size={16}
                  color={
                    feedback.tone === 'ok'
                      ? palette.statusRunning
                      : feedback.tone === 'warn'
                        ? palette.statusWarning
                        : palette.accentPrimary
                  }
                />
                <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: palette.textPrimary }}>
                  {feedback.text}
                </Text>
              </View>
            ) : null}

            {/* Waiting return hint */}
            {awaitingReturn ? (
              <Text style={[Typography.caption, { color: palette.accentPrimary }]}>
                正在等待从系统页返回，完成开关后会自动更新状态…
              </Text>
            ) : null}

            {/* Why needed */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>为什么需要这项权限</Text>
              <Text style={{ fontSize: 14, lineHeight: 21, color: palette.textPrimary }}>
                {options.reasonOverride || meta.whyNeeded}
              </Text>
              {check?.detail ? (
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  当前说明：{check.detail}
                </Text>
              ) : null}
            </View>

            {/* Unlocked capabilities */}
            <SurfaceBlock style={{ gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>开启后立刻解锁</Text>
              {meta.unlocks.map((item) => (
                <View key={item} style={styles.bulletRow}>
                  <CheckCircle2 size={14} color={palette.statusRunning} style={{ marginTop: 2 }} />
                  <Text style={{ flex: 1, fontSize: 13.5, lineHeight: 19, color: palette.textPrimary }}>
                    {item}
                  </Text>
                </View>
              ))}
            </SurfaceBlock>

            {/* Step-by-step system page guide */}
            {showSteps && meta.settingsSteps ? (
              <SurfaceBlock style={{ gap: 8 }}>
                <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>
                  系统页面操作指引
                </Text>
                {meta.settingsSteps.map((step, index) => (
                  <View key={step} style={styles.stepRow}>
                    <View
                      style={[
                        styles.stepIndex,
                        { backgroundColor: palette.accentSoft },
                      ]}>
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '700',
                          color: palette.accentPrimary,
                        }}>
                        {index + 1}
                      </Text>
                    </View>
                    <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: palette.textPrimary }}>
                      {step}
                    </Text>
                  </View>
                ))}
              </SurfaceBlock>
            ) : null}

            {/* Android 13+ Restricted Settings escape hatch */}
            {meta.restrictedSettingsHint && !isGranted ? (
              <View
                style={[
                  styles.restrictedBox,
                  { backgroundColor: palette.statusWarnSoft, borderColor: palette.borderSubtle },
                ]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <LockOpen size={15} color={palette.statusWarning} />
                  <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textPrimary }}>
                    开关是灰色的点不动？
                  </Text>
                </View>
                <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.textSecondary }}>
                  {meta.restrictedSettingsHint}
                </Text>
                <TextButton
                  label="去应用信息页解锁「受限设置」→"
                  onPress={() => void handleOpenAppDetails()}
                />
              </View>
            ) : null}

            {/* Privacy commitment */}
            <View
              style={[
                styles.privacyBox,
                { backgroundColor: palette.bgSubtle, borderColor: palette.borderSubtle },
              ]}>
              <ShieldCheck size={16} color={palette.accentPrimary} style={{ marginTop: 1 }} />
              <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: palette.textSecondary }}>
                {meta.privacyPromise}
              </Text>
            </View>

            {/* Footer actions */}
            <View style={{ gap: 10, paddingTop: 4 }}>
              <SecondaryButton
                label={verifying ? '正在实时读取系统数据…' : '实测读取（检验权限是否真生效）'}
                disabled={verifying}
                onPress={() => void handleVerifyLive()}
              />
              {isUnavailable ? (
                <SecondaryButton label="知道了" onPress={() => modalRef.current?.dismiss()} />
              ) : isGranted ? (
                <>
                  <SecondaryButton label="完成" onPress={() => modalRef.current?.dismiss()} />
                  <View style={{ alignItems: 'center', paddingTop: 2 }}>
                    <TextButton
                      label="前往系统设置管理或关闭此权限"
                      tone="muted"
                      onPress={() => void (activeKey === 'notification_listener'
                        ? handlePrimaryAction()
                        : handleOpenAppDetails())}
                    />
                  </View>
                </>
              ) : (
                <>
                  <PrimaryButton
                    label={primaryLabel}
                    disabled={busy}
                    onPress={() => void handlePrimaryAction()}
                  />
                  <View style={styles.secondaryRow}>
                    <SecondaryButton
                      label={isPartial ? '保持当前状态' : '稍后再说'}
                      style={{ flex: 1 }}
                      onPress={() => modalRef.current?.dismiss()}
                    />
                    {meta.kind === 'runtime' && !isBlocked ? (
                      <SecondaryButton
                        label="系统设置"
                        style={{ paddingHorizontal: 14 }}
                        onPress={() => void handleOpenAppDetails()}
                      />
                    ) : null}
                  </View>
                </>
              )}
              {isPartial && activeKey === 'location' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <ExternalLink size={12} color={palette.textTertiary} />
                  <TextButton
                    label="也可以直接打开系统应用权限页手动选择"
                    tone="muted"
                    onPress={() => void handleOpenAppDetails()}
                  />
                </View>
              ) : null}
            </View>
          </BottomSheetScrollView>
        ) : null}
      </BottomSheetModal>
    );
  },
);

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 34,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sectionLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  stepIndex: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  restrictedBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  privacyBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
});
