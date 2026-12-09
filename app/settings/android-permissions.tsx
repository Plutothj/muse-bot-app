import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Platform, Text, View } from 'react-native';

import {
  ListRow,
  ProgressBar,
  SpecPage,
  StatusDot,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  CORE_PERMISSIONS,
  applyGrantToSensing,
  checkAll,
  requestNextMissing,
  requestPermission,
  type PermissionKey,
} from '@/src/services/permissions/orchestrator';
import {
  getAssistantRoleState,
  getWakeWordState,
  requestAssistantRole,
  startWakeWordListener,
  stopWakeWordListener,
} from '@/src/services/device/nativeAgent';

/**
 * Android 权限矩阵 — eight core grants in one list, with a live X/8 progress
 * counter and a guided "补齐" pass.
 *
 * Runtime permissions prompt in-app; Health Connect and the special accesses
 * open their own system pages, and the list refreshes when the app returns.
 */
export default function AndroidPermissionsScreen() {
  const palette = useSpecPalette();
  const [granted, setGranted] = useState<Record<PermissionKey, boolean> | null>(null);
  const [busy, setBusy] = useState(false);
  const [wake, setWake] = useState<{ running: boolean; hasModel: boolean; error?: string | null }>({
    running: false,
    hasModel: false,
  });
  const [assistantRole, setAssistantRole] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    const [next, wakeState, role] = await Promise.all([
      checkAll(),
      getWakeWordState(),
      getAssistantRoleState(),
    ]);
    setGranted(next);
    setWake(wakeState);
    setAssistantRole(role);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // Coming back from a system page does not always re-focus the screen, so the
  // app-state transition re-checks every grant.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  async function open(key: PermissionKey) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await requestPermission(key);
      if (result.ok) await applyGrantToSensing(key);
      await refresh();
      if (result.openedSettings) {
        Alert.alert('已打开系统页面', '完成授权后返回 Muse，列表会自动更新。');
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * Walks the missing permissions in order. Runtime grants chain without
   * leaving the app; the first settings page stops the pass because the user has
   * to toggle it there. Tapping again after returning continues.
   */
  async function fillMissing() {
    if (busy) return;
    setBusy(true);
    try {
      for (let index = 0; index < CORE_PERMISSIONS.length; index += 1) {
        const next = await requestNextMissing();
        if (!next.key) break;
        if (next.openedSettings) {
          Alert.alert('已打开系统页面', '完成授权后返回 Muse，再点一次「补齐」会自动继续下一项。');
          break;
        }
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const enabledCount = granted ? Object.values(granted).filter(Boolean).length : 0;
  const total = CORE_PERMISSIONS.length;

  return (
    <SpecPage header={{ left: 'back', title: 'Android 权限矩阵' }}>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
        这些权限只在你主动开启后生效，随时可关闭。敏感操作（支付、发消息、拨号）执行前仍会单独弹窗确认。
      </Text>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
            已开启 {enabledCount}/{total} 项核心感知
          </Text>
          <TextButton label={busy ? '处理中…' : '一键补齐'} onPress={() => void fillMissing()} />
        </View>
        <ProgressBar progress={(enabledCount / total) * 100} />
      </View>

      <View>
        {CORE_PERMISSIONS.map((permission, index) => {
          const isGranted = granted?.[permission.key] ?? false;
          return (
            <ListRow
              key={permission.key}
              last={index === CORE_PERMISSIONS.length - 1}
              onPress={() => void open(permission.key)}
              right={
                <TextButton
                  label={isGranted ? '已授权' : '去开启'}
                  tone={isGranted ? 'muted' : 'accent'}
                  onPress={() => void open(permission.key)}
                />
              }>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <StatusDot tone={isGranted ? 'ok' : 'warn'} />
                <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>
                  {permission.title}
                </Text>
              </View>
              <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                {permission.description}
                {permission.kind === 'settings' ? ' · 需在系统页开启' : ''}
              </Text>
            </ListRow>
          );
        })}
      </View>

      <View>
        <ListRow
          title="唤醒词"
          description={
            wake.hasModel
              ? '说出唤醒词即可唤起语音界面，全程在本机识别。'
              : '未安装离线唤醒词模型，当前仅做语音能量检测。'
          }
          right={
            <TextButton
              label={wake.running ? '关闭' : '开启'}
              tone={wake.running ? 'muted' : 'accent'}
              onPress={async () => {
                try {
                  if (wake.running) {
                    await stopWakeWordListener();
                  } else {
                    const started = await startWakeWordListener();
                    if (!started) {
                      Alert.alert(
                        '无法开启唤醒词',
                        '需要麦克风权限，并且不能在与其他录音应用冲突时开启。请允许麦克风后重试。',
                      );
                    }
                  }
                } finally {
                  setWake(await getWakeWordState());
                }
              }}
            />
          }
        />
        {wake.error ? (
          <Text style={[Typography.caption, { color: palette.statusDanger }]}>{wake.error}</Text>
        ) : null}
        <ListRow
          last
          title="系统默认助理"
          description="设为默认助理后，长按 Home / 电源键即可唤起 Muse 语音界面。"
          right={
            <TextButton
              label={assistantRole ? '重新设置' : '去设置'}
              onPress={async () => {
                await requestAssistantRole();
                setAssistantRole(await getAssistantRoleState());
                Alert.alert(
                  '在系统对话框中选择 Muse',
                  '如果列表里没有 Muse，请确认「设置 → 应用 → 默认应用 → 数字助理」中已选中 Muse。',
                );
              }}
            />
          }
        />
      </View>
    </SpecPage>
  );
}
