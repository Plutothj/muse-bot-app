import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  ListRow,
  SectionHeading,
  SurfaceBlock,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import {
  getNotificationListenerState,
  type NotificationListenerState,
} from '@/src/services/device/nativeAgent';
import { Radius, Spacing } from '@/src/theme/tokens';

function SourceRow({
  label,
  value,
  description,
  last,
}: {
  label: string;
  value: string;
  description?: string;
  last?: boolean;
}) {
  const palette = useSpecPalette();
  return (
    <ListRow last={last}>
      <View accessible accessibilityLabel={[label, value, description].filter(Boolean).join('。')} style={styles.row}>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>{label}</Text>
        <Text style={[Typography.cardTitle, { color: palette.textPrimary }]}>{value}</Text>
        {description ? (
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>{description}</Text>
        ) : null}
      </View>
    </ListRow>
  );
}

/**
 * Self-contained, read-only source transparency. No memory API dependency or
 * props: mount in any settings screen under the existing router/sheet provider.
 * Only the explicit settings button opens the pre-permission explanation.
 */
export function MemorySourcesPanel() {
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const [snapshot, setSnapshot] = useState<NotificationListenerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const focused = useRef(false);
  const request = useRef(0);
  const android = Platform.OS === 'android';

  const refresh = useCallback(async () => {
    if (!focused.current) return;
    const id = ++request.current;
    setSnapshot(null);
    setReadFailed(false);
    setLoading(true);
    try {
      const next = await getNotificationListenerState();
      if (focused.current && request.current === id) setSnapshot(next);
    } catch {
      if (focused.current && request.current === id) setReadFailed(true);
    } finally {
      if (focused.current && request.current === id) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void refresh();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          void refresh();
        } else {
          // Discard observations while Settings can change the grant. A late
          // native response must not restore a stale "connected" snapshot.
          request.current += 1;
          setSnapshot(null);
        }
      });
      return () => {
        focused.current = false;
        request.current += 1;
        subscription.remove();
      };
    }, [refresh]),
  );

  const pendingValue = loading ? '正在读取…' : '未知';
  const unsupported = !android ? '当前平台不支持' : null;
  const permissionValue = unsupported ?? (
    snapshot?.settingsEnabled === true
      ? '已授权'
      : snapshot?.settingsEnabled === false
        ? '未授权'
        : pendingValue
  );
  const connectionValue = unsupported ?? (
    snapshot?.serviceBound === true
      ? '已实际连接'
      : snapshot?.serviceBound === false
        ? '未连接'
        : pendingValue
  );
  const countValue = unsupported ?? (
    snapshot?.recentCount !== null && snapshot?.recentCount !== undefined
      ? `${snapshot.recentCount} 条（原生缓存）`
      : pendingValue
  );
  const latestValue = unsupported ?? (
    snapshot?.latestPostedAt
      ? new Date(snapshot.latestPostedAt).toLocaleString('zh-CN', { hour12: false })
      : snapshot?.recentCount === 0
        ? '当前缓存暂无记录'
        : snapshot?.recentCount !== null && snapshot?.recentCount !== undefined
          ? '未知（未提供通知时间）'
          : pendingValue
  );
  const readHint = !android
    ? '通知访问依赖 Android 通知监听服务；当前平台不读取该来源。'
    : readFailed || snapshot?.statusSource === 'error'
      ? '通知状态读取失败；已能单独确认的授权信息仍会显示，连接与统计保持未知，可刷新重试。'
      : snapshot?.statusSource === 'legacy'
        ? '当前开发版未提供完整通知状态。已授权不代表服务已连接；连接与统计保持未知。'
        : snapshot?.statusSource === 'unavailable'
          ? '当前环境的原生通知能力不可用，无法确认授权、连接与统计；请在 Android 开发版中查看。'
          : snapshot?.settingsEnabled === true && snapshot.serviceBound === false
            ? '系统已授权，但服务目前未连接。可先刷新，再通过下方说明检查系统设置。'
            : '授权与服务连接分别核实。缓存记录不代表已生成记忆或已上传。';

  function openNotificationPrimer() {
    if (!android) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    sheets.openPermissionPrimer('notification_listener', {
      reasonOverride: '用于本机提取快递、账单和行程通知；符合条件的脱敏摘要与结构化字段会上传用于主动提醒。短信收件箱尚未接入。',
      onResolved: () => void refresh(),
    });
  }

  return (
    <View testID="memory-sources-panel" style={styles.panel}>
      <View accessibilityRole="header">
        <SectionHeading>短信与通知来源</SectionHeading>
      </View>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
        查看手机实际能读取什么，以及内容如何处理。
      </Text>

      <SurfaceBlock style={styles.surface}>
        <SourceRow
          label="短信收件箱"
          value="尚未实现"
          description="目前不能读取收件箱或历史短信。发送短信的权限不代表读取权限；短信应用发出的通知只按下方通知来源处理。"
        />
        <SourceRow label="Android 通知访问" value={permissionValue} />
        <SourceRow label="通知监听服务" value={connectionValue} />
        <SourceRow label="近期接收数量" value={countValue} />
        <SourceRow
          last
          label="最近通知时间"
          value={latestValue}
          description="显示通知本身的发布时间，不是提取时间或上传时间。"
        />
      </SurfaceBlock>

      <Text accessibilityLiveRegion="polite" style={[Typography.caption, { color: palette.textSecondary }]}>
        {readHint}
      </Text>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
        数量来自当前进程的短期缓存，最多保留 40 条，进程退出后重置；不是短信总数、历史接收总数、记忆条数或上传条数。零条只表示缓存为空。
      </Text>

      <View accessibilityRole="header">
        <SectionHeading>通知内容如何处理</SectionHeading>
      </View>
      <SurfaceBlock style={styles.surface}>
        <SourceRow
          label="原文处理"
          value="设备内缓存与提取"
          description="通知原文先在本机缓存，以本地规则或已启用的本地模型提取；筛选后保留的通知会连同原文存入本机数据库。这条提取流程不使用云端模型兜底。"
        />
        <SourceRow
          label="摘要上传"
          value="部分脱敏摘要会上传"
          description="部分快递、账单、航班及高重要通知会生成最多 140 字符的脱敏摘要，随类别、应用、时间、金额、商户、航班或取件码等结构化字段上报，用于主动提醒。验证码与促销类别不进入这条上报链路。"
        />
        <SourceRow
          last
          label="脱敏与撤权边界"
          value="规则脱敏，不是完全匿名"
          description="脱敏按规则匹配，未识别的个人信息仍可能留在摘要或结构化字段中。当前没有独立的通知摘要上传开关；撤销通知访问会停止新的系统通知接收，不会删除此前本地数据或已上报内容。"
        />
      </SurfaceBlock>

      {android ? (
        <View style={styles.actions}>
          <Pressable
            testID="memory-sources-notification-settings"
            accessibilityRole="button"
            accessibilityLabel="查看通知访问说明与设置"
            accessibilityHint="先阅读用途与隐私说明，再由你决定是否打开 Android 通知访问设置"
            android_ripple={{ color: palette.borderSubtle }}
            onPress={openNotificationPrimer}
            style={[styles.action, { backgroundColor: palette.accentSoft }]}>
            <Text style={[Typography.cardTitle, styles.actionLabel, { color: palette.textPrimary }]}>
              查看通知访问说明与设置
            </Text>
          </Pressable>
          <Pressable
            testID="memory-sources-refresh"
            accessibilityRole="button"
            accessibilityLabel="刷新通知状态"
            accessibilityHint="只读取状态，不申请权限或打开系统设置"
            accessibilityState={{ disabled: loading, busy: loading }}
            disabled={loading}
            android_ripple={{ color: palette.borderSubtle }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              void refresh();
            }}
            style={[styles.action, { backgroundColor: palette.bgSubtle, opacity: loading ? 0.6 : 1 }]}>
            <Text style={[Typography.cardTitle, styles.actionLabel, { color: palette.textPrimary }]}>
              {loading ? '正在读取通知状态…' : '刷新通知状态'}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: Spacing.sm },
  surface: { paddingVertical: 0 },
  row: { gap: Spacing.xs, minWidth: 0 },
  actions: { gap: Spacing.sm },
  action: {
    minHeight: 48,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionLabel: { textAlign: 'center', flexShrink: 1 },
});
