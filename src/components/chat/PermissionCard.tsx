import * as Haptics from 'expo-haptics';
import { ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { PermissionIcon } from '@/src/components/permissions/PermissionIcon';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import {
  PERMISSION_BY_KEY,
  applyGrantToSensing,
  inspectPermission,
  isPermissionUsable,
  normalizePermissionKey,
  requestPermission,
  type PermissionCheckResult,
} from '@/src/services/permissions/orchestrator';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import type { PermissionCardPayload } from '@/src/types/muse';

/**
 * In-chat permission guidance card.
 *
 * Fixes every flaw of the earlier implementation:
 *  - Persists status & replay outcome into `useMuseStore` (never resets on scroll);
 *  - Never gets stuck in `waiting` if the user returns from system settings without granting;
 *  - Opens our Pre-Permission Primer Sheet for special/blocked permissions (with
 *    1-2-3 steps & restricted-settings unlock);
 *  - Calls `applyGrantToSensing` on BOTH runtime and system-page grants;
 *  - Offers a one-tap「让 Muse 继续」button after grant to close the cloud conversation loop.
 */
export function PermissionCard({
  messageId,
  payload,
}: {
  messageId?: string;
  payload: PermissionCardPayload;
}) {
  const palette = useFlatPalette();
  const sheets = useSheetBus();
  const updatePermissionCard = useMuseStore((s) => s.updatePermissionCard);
  const requestSend = useMuseStore((s) => s.requestSend);
  const activeThreadId = useMuseStore((s) => s.activeThreadId);

  const key = normalizePermissionKey(payload.permission);
  const meta = PERMISSION_BY_KEY[key];

  const [status, setStatus] = useState<PermissionCardPayload['status']>(payload.status);
  const [check, setCheck] = useState<PermissionCheckResult | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(payload.resultText ?? null);
  const [continued, setContinued] = useState(false);
  const replayed = useRef(Boolean(payload.resultText));

  function persistStatus(next: PermissionCardPayload['status'], resultText?: string) {
    setStatus(next);
    if (messageId) {
      updatePermissionCard(messageId, {
        status: next,
        ...(resultText !== undefined ? { resultText } : {}),
      });
    }
  }

  async function replay() {
    if (!payload.retry || replayed.current) return;
    replayed.current = true;
    setBusy(true);
    try {
      const response = await dispatchDeviceTool({
        callId: `perm-retry-${key}-${Date.now()}`,
        tool: payload.retry.tool as never,
        args: payload.retry.args,
        requiresUserConfirm: payload.retry.requiresUserConfirm ?? false,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      setResult(response.message);
      if (messageId) {
        updatePermissionCard(messageId, { status: 'granted', resultText: response.message });
      }
      Haptics.notificationAsync(
        response.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Warning,
      );
    } finally {
      setBusy(false);
    }
  }

  // Initial check: reflect already-granted permissions without replaying twice.
  useEffect(() => {
    let cancelled = false;
    void inspectPermission(key).then((inspected) => {
      if (cancelled) return;
      setCheck(inspected);
      if (isPermissionUsable(inspected.status) && status === 'pending') {
        persistStatus('granted');
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Re-check when returning from system settings; NEVER stay trapped in `waiting`.
  useEffect(() => {
    if (status === 'dismissed') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const wasWaiting = waiting;
      setWaiting(false);
      void inspectPermission(key).then(async (inspected) => {
        setCheck(inspected);
        if (isPermissionUsable(inspected.status)) {
          setHint(null);
          await applyGrantToSensing(key);
          persistStatus('granted');
          if (payload.retry) void replay();
        } else if (wasWaiting) {
          setHint('暂未检测到开启，点「查看操作步骤」按指引开启，或先点击「稍后」。');
        }
      });
    });
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, payload.retry, status, waiting]);

  function openGuide() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    sheets.openPermissionPrimer(key, {
      reasonOverride: payload.reason,
      onResolved: (resolved) => {
        setCheck(resolved);
        if (isPermissionUsable(resolved.status)) {
          setWaiting(false);
          setHint(null);
          void applyGrantToSensing(key);
          persistStatus('granted');
          if (payload.retry) void replay();
        }
      },
    });
  }

  async function grant() {
    if (busy) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    // Special system-page permissions, Health Connect, or permanently blocked runtime grants
    // always open the step-by-step Primer Sheet first so the user knows what to tap.
    if (
      meta.kind === 'settings' ||
      meta.kind === 'health' ||
      check?.status === 'blocked'
    ) {
      openGuide();
      return;
    }

    setBusy(true);
    setHint(null);
    try {
      const outcome = await requestPermission(key);
      setCheck(outcome.result);
      if (outcome.ok) {
        await applyGrantToSensing(key);
        persistStatus('granted');
        if (payload.retry) await replay();
      } else if (outcome.openedSettings) {
        setWaiting(true);
      } else if (outcome.needsSettingsRedirect) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setHint('系统已拦截重复弹窗，请点「去系统设置开启」查看步骤并手动打开。');
      } else if (outcome.userDeclined) {
        setHint('你选择了暂不开启，随时可重新点击开启。');
      } else if (outcome.message) {
        setHint(outcome.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function resumeConversation() {
    if (continued) return;
    setContinued(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const followUp = result
      ? `我已开启「${payload.title}」权限，本机刚拿到结果：${result}。请基于这个结果继续帮我处理刚才的请求。`
      : `我已开启「${payload.title}」权限，请继续刚才的操作。`;
    requestSend({ threadId: activeThreadId, text: followUp });
  }

  const granted = status === 'granted';
  const needsPrimerCta =
    meta.kind === 'settings' || meta.kind === 'health' || check?.status === 'blocked';

  return (
    <View
      testID="permission-card"
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.header}>
        <PermissionIcon name={meta.icon} tier={meta.tier} size={16} boxSize={30} />
        <Text style={[styles.title, { color: palette.text }]}>
          需要「{payload.title || meta.shortTitle}」权限
        </Text>
        <View
          style={[
            styles.badge,
            { backgroundColor: granted ? palette.surfaceAlt : palette.primarySoft },
          ]}>
          <Text
            style={{
              fontSize: 11,
              fontWeight: '600',
              color: granted ? palette.success : palette.primary,
            }}>
            {granted ? (check?.badge ?? '已开启') : (check?.badge ?? '待开启')}
          </Text>
        </View>
      </View>

      <Text style={[styles.reason, { color: palette.textSecondary }]}>{payload.reason}</Text>

      {waiting ? (
        <Text style={[styles.hint, { color: palette.primary }]}>
          正在等待从系统页返回，完成后会自动继续；也可点下方重试或跳过。
        </Text>
      ) : null}

      {hint ? (
        <Text style={[styles.hint, { color: palette.warning }]}>{hint}</Text>
      ) : null}

      {result ? (
        <View style={[styles.resultBox, { backgroundColor: palette.surfaceAlt }]}>
          <Text selectable style={[styles.result, { color: palette.text }]}>
            {result}
          </Text>
        </View>
      ) : null}

      {status === 'dismissed' ? (
        <View style={styles.actions}>
          <Text style={[styles.hint, { color: palette.textTertiary, flex: 1 }]}>
            已跳过，随时可在「设置 → 系统权限中心」开启。
          </Text>
          <Pressable
            onPress={() => {
              persistStatus('pending');
              setHint(null);
            }}
            hitSlop={8}>
            <Text style={{ color: palette.primary, fontSize: 12.5, fontWeight: '600' }}>
              重新开启
            </Text>
          </Pressable>
        </View>
      ) : granted ? (
        <View style={styles.actions}>
          <Text style={[styles.hint, { color: palette.success }]}>
            {busy ? '正在重试…' : result ? '已开启并读取' : '权限已开启'}
          </Text>
          {payload.retry && !result ? (
            <Pressable
              testID="permission-retry"
              onPress={() => void replay()}
              disabled={busy}
              style={[styles.secondaryButton, { backgroundColor: palette.surfaceAlt }]}>
              <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '600' }}>
                重试获取
              </Text>
            </Pressable>
          ) : !continued ? (
            <Pressable
              testID="permission-continue"
              onPress={resumeConversation}
              style={[styles.primaryButton, { backgroundColor: palette.primary }]}>
              <Text style={styles.primaryLabel}>让 Muse 继续</Text>
            </Pressable>
          ) : (
            <Text style={[styles.hint, { color: palette.textTertiary }]}>已通知 Muse 继续</Text>
          )}
        </View>
      ) : (
        <View style={styles.actions}>
          <Pressable
            testID="permission-grant"
            onPress={() => void grant()}
            disabled={busy}
            style={[
              styles.primaryButton,
              { backgroundColor: palette.primary, opacity: busy ? 0.6 : 1 },
            ]}>
            <Text style={styles.primaryLabel}>
              {busy ? '处理中…' : needsPrimerCta ? '去系统设置开启' : '立即开启'}
            </Text>
          </Pressable>
          <Pressable onPress={openGuide} hitSlop={8} style={styles.guideLink}>
            <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '500' }}>
              查看说明
            </Text>
            <ChevronRight size={13} color={palette.textTertiary} />
          </Pressable>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              setWaiting(false);
              persistStatus('dismissed');
            }}
            hitSlop={8}
            style={{ marginLeft: 'auto' }}>
            <Text style={{ color: palette.textTertiary, fontSize: 12.5, fontWeight: '500' }}>
              稍后
            </Text>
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
  title: { fontSize: 14.5, fontWeight: '600', flex: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
  reason: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 12.5, lineHeight: 18 },
  resultBox: { padding: 10, borderRadius: 12 },
  result: { fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2, flexWrap: 'wrap' },
  primaryButton: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 12 },
  primaryLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  secondaryButton: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
  guideLink: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});

export function usePermissionPalette(): FlatColorScheme {
  return useFlatPalette();
}
