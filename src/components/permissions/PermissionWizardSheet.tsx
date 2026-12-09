import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { CheckCircle2, LockOpen, ShieldCheck, Sparkles } from 'lucide-react-native';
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
  ProgressBar,
  SecondaryButton,
  SurfaceBlock,
  TextButton,
  Typography,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  PERMISSION_BY_KEY,
  WIZARD_ORDER,
  inspectPermission,
  isPermissionUsable,
  listPendingWizardKeys,
  openAppDetailsSettings,
  openPermissionSystemSettings,
  requestBackgroundLocationUpgrade,
  requestPermission,
  type PermissionCheckResult,
  type PermissionKey,
} from '@/src/services/permissions/orchestrator';
import { showToast } from '@/src/services/toast';

export type PermissionWizardOptions = {
  /** Subset of keys to walk; defaults to the core wizard order. */
  keys?: PermissionKey[];
  /** Called whenever any permission changes or the wizard finishes. */
  onChange?: () => void;
};

export type PermissionWizardHandle = {
  open: (options?: PermissionWizardOptions) => void;
  close: () => void;
};

/**
 * Step-by-step guided permission wizard.
 *
 * Replaces the old `fillMissing()` loop that repeatedly re-prompted declined
 * runtime grants in a tight loop and froze on the first settings page.
 *
 * Every step shows a calm Primer card, lets the user explicitly grant OR skip,
 * never re-asks skipped items in the same run, and automatically advances when
 * returning from a system settings screen.
 */
export const PermissionWizardSheet = forwardRef<PermissionWizardHandle>(
  function PermissionWizardSheet(_props, ref) {
    const palette = useSpecPalette();
    const modalRef = useRef<BottomSheetModal>(null);

    const [queue, setQueue] = useState<PermissionKey[]>([]);
    const [index, setIndex] = useState(0);
    const [currentCheck, setCurrentCheck] = useState<PermissionCheckResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [grantedCount, setGrantedCount] = useState(0);
    const [skippedCount, setSkippedCount] = useState(0);
    const [hint, setHint] = useState<string | null>(null);
    const [awaitingSettings, setAwaitingSettings] = useState(false);

    const optionsRef = useRef<PermissionWizardOptions>({});
    const isOpenRef = useRef(false);

    const currentKey: PermissionKey | null = index < queue.length ? queue[index] : null;
    const isDone = queue.length === 0 || index >= queue.length;

    const loadStepCheck = useCallback(async (key: PermissionKey | null) => {
      if (!key) {
        setCurrentCheck(null);
        return;
      }
      const result = await inspectPermission(key);
      setCurrentCheck(result);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        open: (opts = {}) => {
          optionsRef.current = opts;
          setBusy(false);
          setGrantedCount(0);
          setSkippedCount(0);
          setHint(null);
          setAwaitingSettings(false);
          isOpenRef.current = true;

          void listPendingWizardKeys(new Set(), opts.keys ?? WIZARD_ORDER).then(async (pending) => {
            setQueue(pending);
            setIndex(0);
            await loadStepCheck(pending[0] ?? null);
            modalRef.current?.present();
          });
        },
        close: () => {
          isOpenRef.current = false;
          modalRef.current?.dismiss();
        },
      }),
      [loadStepCheck],
    );

    const advance = useCallback(
      (nextIndex: number, nextQueue: PermissionKey[]) => {
        setHint(null);
        setAwaitingSettings(false);
        setIndex(nextIndex);
        void loadStepCheck(nextQueue[nextIndex] ?? null);
        optionsRef.current.onChange?.();
      },
      [loadStepCheck],
    );

    // Auto-advance cleanly when the user returns from a system settings screen.
    useEffect(() => {
      if (!currentKey) return;
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active' || !isOpenRef.current || !awaitingSettings) return;
        setAwaitingSettings(false);
        void inspectPermission(currentKey).then((next) => {
          setCurrentCheck(next);
          const fulfilled =
            currentKey === 'location'
              ? next.status === 'granted' ||
                (isPermissionUsable(next.status) && Boolean(next.meta?.background))
              : isPermissionUsable(next.status);
          if (fulfilled) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showToast(`${PERMISSION_BY_KEY[currentKey].shortTitle}已开启`);
            setGrantedCount((n) => n + 1);
            advance(index + 1, queue);
          } else {
            setHint('检测到尚未开启，你可以再试一次，或先点击「跳过这一项」继续下一项。');
          }
        });
      });
      return () => sub.remove();
    }, [advance, awaitingSettings, currentKey, index, queue]);

    async function handleGrantStep() {
      if (!currentKey || busy) return;
      const meta = PERMISSION_BY_KEY[currentKey];
      setBusy(true);
      setHint(null);

      try {
        // Location already has foreground -> offer background upgrade in-step
        if (
          currentKey === 'location' &&
          currentCheck?.status === 'partial' &&
          currentCheck.meta?.foreground &&
          !currentCheck.meta?.background
        ) {
          setAwaitingSettings(true);
          const outcome = await requestBackgroundLocationUpgrade();
          setCurrentCheck(outcome.result);
          if (outcome.ok) {
            setAwaitingSettings(false);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            setGrantedCount((n) => n + 1);
            advance(index + 1, queue);
          } else if (!outcome.openedSettings) {
            setAwaitingSettings(false);
            setHint('前台定位已可用，你也可以先跳过「始终允许」继续下一步。');
          }
          return;
        }

        // Special settings / Health Connect / permanently blocked runtime -> open system settings
        if (
          meta.kind === 'settings' ||
          meta.kind === 'health' ||
          currentCheck?.status === 'blocked'
        ) {
          setAwaitingSettings(true);
          const opened = await openPermissionSystemSettings(currentKey);
          if (!opened) {
            setAwaitingSettings(false);
            setHint('未能打开系统页面，你可以先跳过，稍后在系统设置里开启。');
            return;
          }
          const after = await inspectPermission(currentKey);
          setCurrentCheck(after);
          if (isPermissionUsable(after.status)) {
            setAwaitingSettings(false);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            setGrantedCount((n) => n + 1);
            advance(index + 1, queue);
          }
          return;
        }

        // Standard runtime grant
        const outcome = await requestPermission(currentKey);
        setCurrentCheck(outcome.result);
        if (outcome.ok) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setGrantedCount((n) => n + 1);
          advance(index + 1, queue);
        } else if (outcome.needsSettingsRedirect) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          setHint('系统已拦截重复弹窗：可点击下方按钮前往系统设置开启，或先跳过这一项。');
        } else if (outcome.userDeclined) {
          setHint('已记录暂不开启，你可以点击「跳过这一项」继续配置其他能力。');
        }
      } finally {
        setBusy(false);
      }
    }

    function handleSkipStep() {
      Haptics.selectionAsync();
      setSkippedCount((n) => n + 1);
      advance(index + 1, queue);
    }

    const meta = currentKey ? PERMISSION_BY_KEY[currentKey] : null;
    const total = queue.length;
    const progressPct = total === 0 ? 100 : Math.min(100, (index / total) * 100);

    const isUpgradeBgLocation =
      currentKey === 'location' &&
      currentCheck?.status === 'partial' &&
      Boolean(currentCheck.meta?.foreground);

    const primaryLabel = busy
      ? '处理中…'
      : isUpgradeBgLocation
        ? '升级为「始终允许」'
        : currentCheck?.status === 'blocked'
          ? '前往系统设置开启'
          : meta?.kind === 'health'
            ? '前往 Health Connect 授权'
            : meta?.kind === 'settings'
              ? '前往系统页面开启'
              : '允许开启这一项';

    return (
      <BottomSheetModal
        ref={modalRef}
        snapPoints={['72%', '92%']}
        enableDynamicSizing={false}
        onDismiss={() => {
          isOpenRef.current = false;
          setAwaitingSettings(false);
          optionsRef.current.onChange?.();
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
        <BottomSheetScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          {isDone || !meta ? (
            <View style={styles.doneBox}>
              <View style={[styles.doneBadge, { backgroundColor: palette.statusOkSoft }]}>
                <Sparkles size={26} color={palette.statusRunning} />
              </View>
              <Text style={{ fontSize: 18, fontWeight: '700', color: palette.textPrimary }}>
                {total === 0 ? '核心权限都已开启' : '本次引导已完成'}
              </Text>
              <Text
                style={[
                  Typography.caption,
                  { color: palette.textSecondary, textAlign: 'center', maxWidth: 280 },
                ]}>
                {total === 0
                  ? 'Muse 的位置、通知、日历与核心感知均已就绪，随时可以开始使用。'
                  : `本次新开启 ${grantedCount} 项${skippedCount > 0 ? `，跳过 ${skippedCount} 项` : ''}。所有权限随时都能在设置页单独调整。`}
              </Text>
              <PrimaryButton
                label="完成"
                style={{ width: '100%', marginTop: 8 }}
                onPress={() => modalRef.current?.dismiss()}
              />
            </View>
          ) : (
            <>
              {/* Step header & progress */}
              <View style={{ gap: 8 }}>
                <View style={styles.topRow}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>
                    分步配置向导 · 第 {index + 1} / {total} 步
                  </Text>
                  <TextButton
                    label="结束向导"
                    tone="muted"
                    onPress={() => modalRef.current?.dismiss()}
                  />
                </View>
                <ProgressBar progress={progressPct} />
              </View>

              {/* Permission summary */}
              <View style={styles.headerRow}>
                <PermissionIcon name={meta.icon} tier={meta.tier} size={22} boxSize={44} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>
                    {isUpgradeBgLocation ? '升级为「始终允许」位置' : meta.title}
                  </Text>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    {meta.description}
                  </Text>
                </View>
              </View>

              {hint ? (
                <View
                  style={[
                    styles.hintBox,
                    { backgroundColor: palette.statusWarnSoft, borderColor: palette.statusWarning },
                  ]}>
                  <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.textPrimary }}>
                    {hint}
                  </Text>
                </View>
              ) : null}

              {awaitingSettings ? (
                <Text style={[Typography.caption, { color: palette.accentPrimary }]}>
                  已打开系统设置页，完成开启后按返回键，向导会自动进入下一步…
                </Text>
              ) : null}

              <Text style={{ fontSize: 14, lineHeight: 21, color: palette.textPrimary }}>
                {isUpgradeBgLocation
                  ? '你已开启前台精准定位。再升级为「始终允许」，离开家或快到常去地点时，Muse 才能在后台自动触发带伞与顺路提醒。'
                  : meta.whyNeeded}
              </Text>

              <SurfaceBlock style={{ gap: 8 }}>
                {meta.unlocks.map((item) => (
                  <View key={item} style={styles.bulletRow}>
                    <CheckCircle2 size={14} color={palette.statusRunning} style={{ marginTop: 2 }} />
                    <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: palette.textPrimary }}>
                      {item}
                    </Text>
                  </View>
                ))}
              </SurfaceBlock>

              {(meta.kind === 'settings' ||
                meta.kind === 'health' ||
                currentCheck?.status === 'blocked' ||
                isUpgradeBgLocation) &&
              meta.settingsSteps ? (
                <SurfaceBlock style={{ gap: 6 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '600', color: palette.textSecondary }}>
                    在系统页里这样操作
                  </Text>
                  {meta.settingsSteps.map((step, i) => (
                    <Text
                      key={step}
                      style={{ fontSize: 12.5, lineHeight: 18, color: palette.textPrimary }}>
                      {i + 1}. {step}
                    </Text>
                  ))}
                </SurfaceBlock>
              ) : null}

              {meta.restrictedSettingsHint ? (
                <View
                  style={[
                    styles.restrictedBox,
                    { backgroundColor: palette.statusWarnSoft },
                  ]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <LockOpen size={14} color={palette.statusWarning} />
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: palette.textPrimary }}>
                      如果开关灰掉点不动
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, lineHeight: 17, color: palette.textSecondary }}>
                    {meta.restrictedSettingsHint}
                  </Text>
                  <TextButton
                    label="先去解锁「受限设置」→"
                    onPress={() => {
                      setAwaitingSettings(true);
                      void openAppDetailsSettings();
                    }}
                  />
                </View>
              ) : null}

              <View style={styles.privacyRow}>
                <ShieldCheck size={14} color={palette.accentPrimary} style={{ marginTop: 2 }} />
                <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: palette.textSecondary }}>
                  {meta.privacyPromise}
                </Text>
              </View>

              <View style={{ gap: 10, paddingTop: 2 }}>
                <PrimaryButton
                  label={primaryLabel}
                  disabled={busy}
                  onPress={() => void handleGrantStep()}
                />
                <SecondaryButton
                  label={index + 1 === total ? '跳过并完成' : '跳过这一项'}
                  disabled={busy}
                  onPress={handleSkipStep}
                />
              </View>
            </>
          )}
        </BottomSheetScrollView>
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
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  hintBox: {
    padding: 11,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  restrictedBox: {
    padding: 12,
    borderRadius: 12,
    gap: 6,
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  doneBox: {
    alignItems: 'center',
    paddingVertical: 28,
    gap: 12,
  },
  doneBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
