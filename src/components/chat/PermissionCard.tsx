import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import {
  applyGrantToSensing,
  checkPermission,
  requestPermission,
} from '@/src/services/permissions/orchestrator';
import type { PermissionCardPayload } from '@/src/types/muse';

/**
 * In-chat permission guidance.
 *
 * The card is created by the device tool that failed, so it knows the exact
 * call to replay. Granting happens in place; a system-page grant is detected on
 * the next foreground, then the read-only call is replayed and its result shown
 * on the card. Write tools are not replayed.
 */
export function PermissionCard({
  payload,
}: {
  payload: PermissionCardPayload;
}) {
  const palette = useFlatPalette();
  const [status, setStatus] = useState<PermissionCardPayload['status']>(payload.status);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const replayed = useRef(false);

  async function replay() {
    if (!payload.retry || replayed.current) return;
    replayed.current = true;
    setBusy(true);
    try {
      const response = await dispatchDeviceTool({
        callId: `perm-retry-${payload.permission}-${Date.now()}`,
        tool: payload.retry.tool as never,
        args: payload.retry.args,
        requiresUserConfirm: payload.retry.requiresUserConfirm ?? false,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      setResult(response.message);
      Haptics.notificationAsync(
        response.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Warning,
      );
    } finally {
      setBusy(false);
    }
  }

  // A grant may already exist when the card mounts (the user could have gone to
  // settings before noticing the card). Reflect it without replaying twice.
  useEffect(() => {
    let cancelled = false;
    void checkPermission(payload.permission).then((granted) => {
      if (!cancelled && granted) setStatus('granted');
    });
    return () => {
      cancelled = true;
    };
  }, [payload.permission]);

  // System-page grants (Health Connect, accessibility, usage, battery) can only
  // be detected on the next foreground; replay as soon as the real check passes.
  useEffect(() => {
    if (status === 'dismissed') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void checkPermission(payload.permission).then((granted) => {
        if (!granted) return;
        setStatus('granted');
        setWaiting(false);
        if (payload.retry) void replay();
      });
    });
    return () => subscription.remove();
    // `replay` is stable enough here; the ref guards duplicate execution.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload.permission, payload.retry, status]);

  async function grant() {
    if (busy) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setBusy(true);
    try {
      const outcome = await requestPermission(payload.permission);
      if (outcome.ok) {
        await applyGrantToSensing(payload.permission);
        setStatus('granted');
        if (payload.retry) await replay();
      } else if (outcome.openedSettings) {
        setWaiting(true);
      }
    } finally {
      setBusy(false);
    }
  }

  const granted = status === 'granted';
  const dotColor = granted ? palette.success : palette.warning;

  return (
    <View
      testID="permission-card"
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.header}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <Text style={[styles.title, { color: palette.text }]}>
          需要「{payload.title}」权限
        </Text>
      </View>

      <Text style={[styles.reason, { color: palette.textSecondary }]}>{payload.reason}</Text>

      {waiting ? (
        <Text style={[styles.hint, { color: palette.textTertiary }]}>
          已打开系统页面，授权后返回 Muse 会自动继续。
        </Text>
      ) : null}

      {result ? (
        <Text selectable style={[styles.result, { color: palette.text }]}>
          {result}
        </Text>
      ) : null}

      {status === 'dismissed' ? (
        <Text style={[styles.hint, { color: palette.textTertiary }]}>
          已跳过，可在「设置 → Android 权限矩阵」随时开启。
        </Text>
      ) : granted ? (
        <View style={styles.actions}>
          <Text style={[styles.hint, { color: palette.success }]}>
            {busy ? '正在重试…' : result ? '已开启并重试' : '已开启'}
          </Text>
          {payload.retry && !result ? (
            <Pressable
              testID="permission-retry"
              onPress={() => void replay()}
              disabled={busy}
              style={[styles.secondaryButton, { backgroundColor: palette.surfaceAlt }]}>
              <Text style={{ color: palette.textSecondary, fontSize: 13, fontWeight: '600' }}>
                重试刚才的操作
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : waiting ? null : (
        <View style={styles.actions}>
          <Pressable
            testID="permission-grant"
            onPress={() => void grant()}
            disabled={busy}
            style={[styles.primaryButton, { backgroundColor: palette.primary, opacity: busy ? 0.6 : 1 }]}>
            <Text style={styles.primaryLabel}>{busy ? '处理中…' : '立即开启'}</Text>
          </Pressable>
          <Pressable onPress={() => setStatus('dismissed')} hitSlop={8}>
            <Text style={{ color: palette.textTertiary, fontSize: 13, fontWeight: '500' }}>稍后</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { fontSize: 14.5, fontWeight: '600', flex: 1 },
  reason: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 12.5, lineHeight: 18 },
  result: { fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  primaryButton: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 12 },
  primaryLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  secondaryButton: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
});

/** Kept for callers that want a themed standalone preview. */
export function usePermissionPalette(): FlatColorScheme {
  return useFlatPalette();
}
