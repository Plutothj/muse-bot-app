import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { apiFetch, API_BASE_URL } from '@/src/api/http';
import { alertDialog, confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import {
  FieldInput,
  ListRow,
  PrimaryButton,
  Segmented,
  SpecPage,
  SpecSwitch,
  SurfaceBlock,
  TextButton,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { Typography } from '@/src/theme/tokens';
import { clearAuthToken, hasAuthToken, loadAuthToken, saveAuthToken } from '@/src/services/authToken';
import { deviceChannel, type ChannelState } from '@/src/services/context/DeviceChannel';
import { diagnostics, type DiagnosticEvent } from '@/src/services/diagnostics';
import {
  applyAppUpdate,
  checkForAppUpdate,
  currentAppUpdateInfo,
  shortUpdateId,
} from '@/src/services/appUpdates';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ChatMessage } from '@/src/types/muse';

/**
 * 连接器、服务器与诊断 — the three low-frequency engineering panels share one
 * segmented screen and one form/list vocabulary.
 */

type Tab = 'connectors' | 'server' | 'diagnostics';

const TABS: ReadonlyArray<{ key: Tab; label: string }> = [
  { key: 'connectors', label: '连接器' },
  { key: 'server', label: '服务器' },
  { key: 'diagnostics', label: '诊断' },
];

type ConnectorSwitch = { read: boolean; write: boolean };
type ConnectorMap = Record<string, ConnectorSwitch>;

const CONNECTORS = [
  { id: 'gmail', name: 'Gmail', group: '沟通与日程' },
  { id: 'calendar', name: 'Calendar', group: '沟通与日程' },
  { id: 'notion', name: 'Notion', group: '效率' },
  { id: 'drive', name: 'Google Drive', group: '效率' },
  { id: 'health', name: '运动与健康传感器', group: '健康' },
] as const;

const LEVEL_LABEL = { debug: 'DEBUG', info: 'INFO', warn: 'WARN', error: 'ERROR' } as const;

export default function InfraScreen() {
  const palette = useSpecPalette();
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(
    params.tab === 'server' || params.tab === 'diagnostics' ? params.tab : 'connectors',
  );

  return (
    <SpecPage header={{ left: 'back', title: '系统与诊断' }}>
      <Segmented items={TABS} value={tab} onChange={setTab} />
      {tab === 'connectors' ? <ConnectorsPanel /> : tab === 'server' ? <ServerPanel /> : <DiagnosticsPanel />}
    </SpecPage>
  );
}

function ConnectorsPanel() {
  const palette = useSpecPalette();
  const client = useQueryClient();

  const { data: connectors = {} } = useQuery({
    queryKey: ['connectors'],
    queryFn: async () => {
      const payload = await apiFetch<{ connectors?: ConnectorMap }>('/v1/connectors');
      return payload.connectors ?? {};
    },
    staleTime: 15_000,
    retry: 1,
  });

  const update = useMutation({
    mutationFn: (input: { id: string; patch: Partial<ConnectorSwitch> }) =>
      apiFetch<{ connectors: ConnectorMap }>(`/v1/connectors/${input.id}`, {
        method: 'POST',
        body: input.patch,
      }),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: ['connectors'] });
      const previous = client.getQueryData<ConnectorMap>(['connectors']) ?? {};
      const current = previous[input.id] ?? { read: false, write: false };
      const next: ConnectorSwitch = {
        read: input.patch.read ?? current.read,
        write: input.patch.write ?? current.write,
      };
      if (next.write) next.read = true;
      client.setQueryData<ConnectorMap>(['connectors'], { ...previous, [input.id]: next });
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) client.setQueryData(['connectors'], context.previous);
      void alertDialog({
        title: '保存失败',
        message: error instanceof Error ? error.message : '请稍后再试',
      });
    },
    onSuccess: (result) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      client.setQueryData(['connectors'], result.connectors);
    },
  });

  const groups = [...new Set(CONNECTORS.map((item) => item.group))];

  return (
    <>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>
        读写权限分开控制。允许写入会自动开启读取；敏感内容（验证码、重置密码链接）会被自动过滤。
      </Text>
      {groups.map((group) => (
        <View key={group}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary, marginBottom: 2 }}>
            {group}
          </Text>
          {CONNECTORS.filter((item) => item.group === group).map((item) => {
            const state = connectors[item.id] ?? { read: false, write: false };
            return (
              <View key={item.id}>
                <ListRow
                  title={item.name}
                  description={state.read || state.write ? '已连接' : '未连接'}
                />
                <ListRow
                  title="允许读取"
                  description="读取邮件、日程与文档内容"
                  right={
                    <SpecSwitch
                      value={state.read}
                      accessibilityLabel={`${item.name} 读取`}
                      onChange={(value) => update.mutate({ id: item.id, patch: { read: value } })}
                    />
                  }
                />
                <ListRow
                  title="允许写入 / 发送"
                  description="关闭时只能读取，不能代你发送"
                  right={
                    <SpecSwitch
                      value={state.write}
                      accessibilityLabel={`${item.name} 写入`}
                      onChange={(value) => update.mutate({ id: item.id, patch: { write: value } })}
                    />
                  }
                />
              </View>
            );
          })}
        </View>
      ))}
    </>
  );
}

function ServerPanel() {
  const palette = useSpecPalette();
  const client = useQueryClient();
  const [token, setToken] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // Live socket state, not just "a token is stored": the two diverged on the
  // production build and the panel happily reported "已设置 Token" while the
  // device was offline.
  const [channel, setChannel] = useState<ChannelState>('idle');

  useEffect(() => {
    void loadAuthToken().then((value) => setSaved(Boolean(value)));
    return deviceChannel.subscribe(setChannel);
  }, []);

  const channelLabel =
    channel === 'open'
      ? '已连接'
      : channel === 'connecting'
        ? '连接中'
        : channel === 'closed'
          ? '已断开，自动重试'
          : '未启动';
  const channelColor =
    channel === 'open'
      ? palette.statusRunning
      : channel === 'closed'
        ? palette.statusDanger
        : palette.statusWarning;

  return (
    <>
      <SurfaceBlock>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>私有服务地址</Text>
        <Text style={[Typography.rowTitle, { color: palette.textPrimary, marginTop: 2 }]}>
          {API_BASE_URL.replace(/^https?:\/\//, '')}
        </Text>
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
          编译时通过 EXPO_PUBLIC_API_URL 指定，运行时不可修改。
        </Text>
      </SurfaceBlock>

      <View>
        <ListRow
          title="访问令牌"
          description="服务端 BOT_API_TOKEN，聊天与设备通道共用"
          right={
            <Text style={[Typography.caption, { color: saved ? palette.statusRunning : palette.textTertiary }]}>
              {saved ? '已设置 Token' : '未设置 Token'}
            </Text>
          }
        />
        <ListRow
          title="实时通道"
          description="手机能力调用与主动消息依赖的 WebSocket"
          right={
            <Text style={[Typography.caption, { color: channelColor }]}>{channelLabel}</Text>
          }
        />
        <View style={{ paddingVertical: 12, gap: 8 }}>
          {hasAuthToken() || saved ? (
            <TextButton
              label="清除已保存的 Token"
              tone="danger"
              onPress={async () => {
                try {
                  await clearAuthToken();
                  setSaved(false);
                  // The running socket still carries the old credential.
                  deviceChannel.reconnect();
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                } catch {
                  void alertDialog({ title: '清除失败', message: '无法更新安全存储，请稍后重试。' });
                }
              }}
            />
          ) : null}
          <TextButton
            label="重新连接通道"
            onPress={() => {
              deviceChannel.reconnect();
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            }}
          />
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            重装后需重新填写访问令牌。请从私有服务管理员处获取，保存前会验证是否有效。令牌保存在本机安全存储中。
          </Text>
          <FieldInput
            value={token}
            onChangeText={setToken}
            placeholder="粘贴服务端 Token"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
          />
          <PrimaryButton
            label={saving ? '验证中…' : '保存并验证 Token'}
            disabled={!token.trim() || saving}
            onPress={async () => {
              if (saving) return;
              setSaving(true);
              try {
                // Check the candidate explicitly before replacing a working
                // credential. This endpoint is read-only and requires auth.
                await apiFetch('/v1/agent/status', { token: token.trim() });
                await saveAuthToken(token);
                deviceChannel.reconnect();
                // Queries that failed with 401 on a new install must recover
                // immediately rather than leave empty pages until a remount.
                void client.invalidateQueries();
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setSaved(true);
                setToken('');
                void alertDialog({ title: '已连接', message: '访问令牌已验证并安全保存，可返回聊天重试。' });
              } catch (error) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                void alertDialog({
                  title: '未能保存',
                  message: error instanceof Error ? error.message : '请检查服务地址和访问令牌后重试。',
                });
              } finally {
                setSaving(false);
              }
            }}
          />
        </View>
      </View>
    </>
  );
}

/**
 * The export is what makes a bug report actionable, so it must include the
 * conversation itself — counts alone forced a second round-trip with the user.
 * Local cache URIs and artifact HTML are dropped: they are meaningless on
 * another device and would bloat the file.
 */
function exportableMessage(message: ChatMessage) {
  return {
    id: message.id,
    threadId: message.threadId,
    role: message.role,
    kind: message.kind,
    createdAt: message.createdAt,
    content: message.content ?? '',
    parentMessageId: message.parentMessageId,
    deliveryState: message.deliveryState,
    isProactive: message.isProactive ?? false,
    toolSteps: message.toolSteps?.map((step) => ({
      id: step.id,
      label: step.label,
      status: step.status,
      durationMs: step.durationMs,
    })),
    attachmentNames: message.attachmentNames,
    approval: message.approval
      ? {
          approvalId: message.approval.approvalId,
          actionType: message.approval.actionType,
          serviceName: message.approval.serviceName,
          title: message.approval.title,
          riskLevel: message.approval.riskLevel,
          status: message.approval.status,
          selectedScope: message.approval.selectedScope,
          proactiveOrigin: message.approval.proactiveOrigin,
        }
      : undefined,
    artifact: message.artifact
      ? {
          id: message.artifact.id,
          title: message.artifact.title,
          type: message.artifact.type,
          updatedAt: message.artifact.updatedAt,
        }
      : undefined,
  };
}

function DiagnosticsPanel() {
  const palette = useSpecPalette();
  const [events, setEvents] = useState<DiagnosticEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const status = useMuseStore((s) => s.status);
  const messages = useMuseStore((s) => s.messages);
  const sideChats = useMuseStore((s) => s.sideChats);
  const messageCount = messages.length;
  const sideChatCount = sideChats.length;
  const updateInfo = currentAppUpdateInfo();

  const refresh = useCallback(() => setEvents(diagnostics.all().slice().reverse()), []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function checkUpdates() {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const result = await checkForAppUpdate();
      if (result.status === 'ready') {
        const confirmed = await confirmDialog({
          title: '新版本已下载',
          message: '重启应用后生效，当前对话不会丢失。',
          confirmLabel: '立即重启',
        });
        if (confirmed) await applyAppUpdate();
        return;
      }
      if (result.status === 'latest') {
        showToast('已是最新版本');
        return;
      }
      if (result.status === 'unavailable') {
        showToast('当前构建未启用热更新');
        return;
      }
      void alertDialog({ title: '检查更新失败', message: result.error });
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function exportJson() {
    if (busy) return;
    setBusy(true);
    try {
      const snapshot = {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        app: {
          version: Constants.expoConfig?.version ?? null,
          build: Constants.expoConfig?.android?.versionCode ?? null,
          platform: Platform.OS,
          osVersion: String(Platform.Version),
        },
        update: updateInfo,
        apiBaseUrl: API_BASE_URL,
        agentStatus: status,
        counts: { messages: messageCount, sideChats: sideChatCount, events: events.length },
        sideChats,
        messages: messages.map(exportableMessage),
        events,
      };
      const file = new FileSystem.File(FileSystem.Paths.cache, `muse-diagnostics-${Date.now()}.json`);
      if (file.exists) file.delete();
      file.create();
      file.write(JSON.stringify(snapshot, null, 2));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: '导出诊断日志' });
      } else {
        void alertDialog({ title: '已保存', message: file.uri });
      }
    } catch (error) {
      void alertDialog({
        title: '导出失败',
        message: error instanceof Error ? error.message : '请稍后再试',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SurfaceBlock>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>本机快照</Text>
        <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 4 }]}>
          消息 {messageCount} 条 · 对话 {sideChatCount} 个 · 事件 {events.length} 条
        </Text>
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
          导出包含对话原文与诊断事件，只保存在本机；发送前请确认收件人。
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 10 }}>
          <TextButton label={busy ? '导出中…' : '导出 JSON'} onPress={() => void exportJson()} />
          <TextButton
            label="清空"
            tone="danger"
            onPress={() =>
              void confirmDialog({
                title: '清空诊断日志？',
                message: '只删除本机记录，不影响云端。',
                confirmLabel: '清空',
                destructive: true,
              }).then((confirmed) => {
                if (!confirmed) return;
                diagnostics.clear();
                refresh();
              })
            }
          />
        </View>
      </SurfaceBlock>

      <SurfaceBlock>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>应用更新</Text>
        <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 4 }]}>
          {updateInfo.isEmbeddedLaunch
            ? '当前运行安装包内置版本'
            : `当前运行更新 ${shortUpdateId(updateInfo.updateId) ?? '已安装'}`}
          {updateInfo.runtimeVersion ? ` · ${updateInfo.runtimeVersion}` : ''}
        </Text>
        {updateInfo.createdAt ? (
          <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 2 }]}>
            发布于 {new Date(updateInfo.createdAt).toLocaleString()}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 10 }}>
          <TextButton
            label={checkingUpdate ? '检查中…' : '检查更新'}
            disabled={checkingUpdate}
            onPress={() => void checkUpdates()}
          />
        </View>
      </SurfaceBlock>

      {events.length === 0 ? (
        <View style={{ paddingVertical: 40, gap: 4 }}>
          <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>还没有记录到事件</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>正常使用一会儿再回来查看</Text>
        </View>
      ) : (
        <View>
          {events.slice(0, 60).map((event, index) => {
            const tone =
              event.level === 'error'
                ? palette.statusDanger
                : event.level === 'warn'
                  ? palette.statusWarning
                  : palette.textTertiary;
            return (
              <View
                key={`${event.at}-${index}`}
                style={{
                  paddingVertical: 10,
                  borderBottomWidth: index === Math.min(events.length, 60) - 1 ? 0 : hairline,
                  borderBottomColor: palette.borderSubtle,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: tone }}>
                    {LEVEL_LABEL[event.level]}
                  </Text>
                  <Text style={[Typography.caption, { color: palette.textTertiary }]}>{event.scope}</Text>
                  <Text style={[Typography.caption, { color: palette.textTertiary, marginLeft: 'auto' }]}>
                    {event.at.slice(11, 19)}
                  </Text>
                </View>
                <Text
                  selectable
                  style={[Typography.caption, { color: palette.textPrimary, marginTop: 3 }]}>
                  {event.message}
                </Text>
                {event.data !== undefined ? (
                  <Text
                    selectable
                    numberOfLines={2}
                    style={{ fontSize: 11, color: palette.textTertiary, marginTop: 2 }}>
                    {JSON.stringify(event.data).slice(0, 400)}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}
