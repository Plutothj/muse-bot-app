import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { OnboardingShell } from '@/src/components/onboarding/OnboardingShell';
import { PermissionIcon } from '@/src/components/permissions/PermissionIcon';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  PrimaryButton,
  SpecSwitch,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  ONBOARDING_PERMISSION_KEYS,
  PERMISSION_BY_KEY,
  inspectPermission,
  isPermissionUsable,
  type PermissionCheckResult,
  type PermissionKey,
} from '@/src/services/permissions/orchestrator';
import { useContextStore } from '@/src/store/useContextStore';
import { loadOnboarding, saveOnboarding } from '@/src/store/useOnboardingStore';

/**
 * 引导 3 · 渐进权限开启
 *
 * - Never ambushes on screen mount (zero cold-start dialogs);
 * - Every card opens our Pre-Permission Primer so the user always knows why and
 *   how before an OS dialog or settings screen appears;
 * - Toggling an already-granted switch OFF opens the Primer with a clear path to
 *   system settings instead of wrongly re-requesting the permission;
 * - "分步一键引导" opens the Stepper Wizard so users can grant or skip cleanly.
 */
export default function PermissionsScreen() {
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const initial = loadOnboarding();
  const [checks, setChecks] = useState<Partial<Record<PermissionKey, PermissionCheckResult>>>({});

  const refresh = useCallback(async () => {
    const entries = await Promise.all(
      ONBOARDING_PERMISSION_KEYS.map(async (key) => [key, await inspectPermission(key)] as const),
    );
    setChecks(Object.fromEntries(entries));
  }, []);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  function openItem(key: PermissionKey, tryingToDisable = false) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    sheets.openPermissionPrimer(key, {
      reasonOverride: tryingToDisable
        ? 'Android 系统权限需要到手机系统应用设置中关闭。点下方按钮即可直达管理页。'
        : undefined,
      onResolved: () => {
        void refresh();
      },
    });
  }

  function startGuidedWizard() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    sheets.openPermissionWizard({
      keys: ONBOARDING_PERMISSION_KEYS,
      onChange: () => {
        void refresh();
      },
    });
  }

  function finish() {
    const grantedMap: Record<string, boolean> = {};
    for (const key of ONBOARDING_PERMISSION_KEYS) {
      const check = checks[key];
      grantedMap[key] = check ? isPermissionUsable(check.status) : false;
    }

    // Keep the sensing store strictly aligned with real OS grants so the user
    // never sees "精确位置" or "日历已开" when permission was skipped.
    useContextStore.getState().setSettings({
      locationPrecision: grantedMap.location ? 'exact' : 'off',
      calendar: Boolean(grantedMap.calendar),
      motion: Boolean(grantedMap.motion),
    });

    saveOnboarding({
      permissions: {
        ...initial.permissions,
        ...grantedMap,
        notifications: Boolean(grantedMap.post_notifications),
      },
    });
    router.push('/(onboarding)/ready' as never);
  }

  const grantedCount = ONBOARDING_PERMISSION_KEYS.filter((key) => {
    const check = checks[key];
    return check ? isPermissionUsable(check.status) : false;
  }).length;

  return (
    <OnboardingShell
      step={3}
      onBack={() => router.back()}
      footer={
        <View style={{ gap: 10 }}>
          <PrimaryButton
            label={grantedCount > 0 ? `继续（已开 ${grantedCount}/${ONBOARDING_PERMISSION_KEYS.length}）` : '先跳过，稍后再开启'}
            onPress={finish}
          />
          {grantedCount > 0 ? (
            <View style={{ alignItems: 'center' }}>
              <TextButton label="更多高级权限可在「设置 → 系统权限中心」随时开启" tone="muted" onPress={finish} />
            </View>
          ) : null}
        </View>
      }>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>开启感知，让它真正懂你</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            每项开关都先说明用途与隐私边界；无需全开即可进入使用
          </Text>
        </View>
        {Platform.OS === 'android' ? (
          <TextButton
            label="分步引导"
            onPress={startGuidedWizard}
            style={{ paddingTop: 6 }}
          />
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        {ONBOARDING_PERMISSION_KEYS.map((key) => {
          const meta = PERMISSION_BY_KEY[key];
          const check = checks[key];
          const isOn = check ? isPermissionUsable(check.status) : false;
          const isPartial = check?.status === 'partial';

          return (
            <Pressable
              key={key}
              onPress={() => openItem(key, false)}
              style={[
                styles.card,
                {
                  backgroundColor: palette.bgSubtle,
                  borderColor: isOn ? palette.accentPrimary : palette.borderSubtle,
                },
              ]}>
              <PermissionIcon name={meta.icon} tier={meta.tier} size={19} boxSize={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>
                    {meta.title}
                  </Text>
                  {isPartial ? (
                    <View style={[styles.miniPill, { backgroundColor: palette.statusWarnSoft }]}>
                      <Text style={{ fontSize: 10.5, fontWeight: '600', color: palette.statusWarning }}>
                        {check?.badge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[Typography.caption, { color: palette.textSecondary }]} numberOfLines={2}>
                  {meta.description}
                </Text>
              </View>
              <SpecSwitch
                value={isOn}
                accessibilityLabel={meta.title}
                onChange={(nextValue) => openItem(key, !nextValue)}
              />
            </Pressable>
          );
        })}
      </View>

      <View style={[styles.privacyNote, { backgroundColor: palette.bgSubtle }]}>
        <ShieldCheck size={15} color={palette.accentPrimary} style={{ marginTop: 1 }} />
        <Text style={[Typography.caption, { flex: 1, color: palette.textSecondary }]}>
          敏感操作（发短信、拨号、删改日程、跨 App 支付）执行前都会强制弹出结构化审批卡，未经你点头绝不执行。
        </Text>
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  miniPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
  },
});
