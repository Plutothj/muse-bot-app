import * as FileSystem from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { AlertTriangle, Bug, Trash2, Share2, Info } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { API_BASE_URL } from '@/src/api/http';
import { diagnostics, type DiagnosticEvent } from '@/src/services/diagnostics';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useFlatPalette } from '@/src/theme/flat';

/**
 * Diagnostics console.
 *
 * Everything here is read-only except clearing: the point is to hand a support
 * engineer (or the user) one JSON file that describes what the app was doing,
 * instead of asking them to reproduce the bug.
 */
const LEVEL_COLORS = {
  debug: 'textTertiary',
  info: 'textSecondary',
  warn: 'warning',
  error: 'danger',
} as const;

export default function DiagnosticsScreen() {
  const palette = useFlatPalette();
  const [events, setEvents] = useState<DiagnosticEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const status = useMuseStore((s) => s.status);
  const messages = useMuseStore((s) => s.messages.length);
  const sideChats = useMuseStore((s) => s.sideChats.length);

  const refresh = useCallback(() => setEvents(diagnostics.all().slice().reverse()), []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function exportJson() {
    if (busy) return;
    setBusy(true);
    try {
      const snapshot = {
        exportedAt: new Date().toISOString(),
        apiBaseUrl: API_BASE_URL,
        agentStatus: status,
        counts: { messages, sideChats, events: events.length },
        events,
      };
      // Matches the new expo-file-system API used elsewhere in the app
      // (app/voice.tsx): a File is constructed from a directory + name.
      const file = new FileSystem.File(
        FileSystem.Paths.cache,
        `muse-diagnostics-${Date.now()}.json`,
      );
      if (file.exists) file.delete();
      file.create();
      file.write(JSON.stringify(snapshot, null, 2));

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: '导出诊断日志',
        });
      } else {
        Alert.alert('已保存', file.uri);
      }
    } catch (error) {
      Alert.alert('导出失败', error instanceof Error ? error.message : '请稍后再试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: palette.canvas }} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: palette.text, fontSize: 20, fontWeight: '700' }}>诊断日志</Text>
        <Text style={{ color: palette.textSecondary, fontSize: 13, lineHeight: 19 }}>
          最近 {events.length} 条运行事件，仅保存在本机。导出后可发给开发者排查问题。
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable
          onPress={exportJson}
          disabled={busy}
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            borderRadius: 12,
            paddingVertical: 11,
            backgroundColor: palette.primary,
            opacity: busy ? 0.6 : 1,
          }}>
          <Share2 size={15} color="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontWeight: '600', fontSize: 13 }}>
            {busy ? '导出中…' : '导出 JSON'}
          </Text>
        </Pressable>
        <Pressable
          onPress={() =>
            Alert.alert('清空诊断日志？', '只删除本机记录，不影响云端。', [
              { text: '取消', style: 'cancel' },
              {
                text: '清空',
                style: 'destructive',
                onPress: () => {
                  diagnostics.clear();
                  refresh();
                },
              },
            ])
          }
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            borderRadius: 12,
            paddingVertical: 11,
            paddingHorizontal: 14,
            backgroundColor: palette.surfaceAlt,
          }}>
          <Trash2 size={15} color={palette.textSecondary} />
          <Text style={{ color: palette.textSecondary, fontWeight: '600', fontSize: 13 }}>清空</Text>
        </Pressable>
      </View>

      {events.length === 0 ? (
        <View style={[styles.empty, { borderColor: palette.border }]}>
          <Bug size={18} color={palette.textTertiary} />
          <Text style={{ color: palette.textSecondary, fontSize: 13 }}>还没有记录到事件</Text>
          <Text style={{ color: palette.textTertiary, fontSize: 12 }}>正常使用一会儿再回来查看</Text>
        </View>
      ) : (
        events.map((event, index) => {
          const tone = palette[LEVEL_COLORS[event.level]] as string;
          return (
            <View
              key={`${event.at}-${index}`}
              style={[
                styles.row,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {event.level === 'error' || event.level === 'warn' ? (
                  <AlertTriangle size={12} color={tone} />
                ) : (
                  <Info size={12} color={tone} />
                )}
                <Text style={{ color: tone, fontSize: 11, fontWeight: '700' }}>
                  {event.level.toUpperCase()}
                </Text>
                <Text style={{ color: palette.textTertiary, fontSize: 11 }}>{event.scope}</Text>
                <Text style={{ color: palette.textTertiary, fontSize: 11, marginLeft: 'auto' }}>
                  {event.at.slice(11, 19)}
                </Text>
              </View>
              <Text style={{ color: palette.text, fontSize: 12.5, marginTop: 5 }} selectable>
                {event.message}
              </Text>
              {event.data !== undefined ? (
                <Text style={{ color: palette.textTertiary, fontSize: 11, marginTop: 4 }} selectable>
                  {JSON.stringify(event.data).slice(0, 400)}
                </Text>
              ) : null}
            </View>
          );
        })
      )}

      <Pressable onPress={() => router.back()} style={{ paddingVertical: 12, alignItems: 'center' }}>
        <Text style={{ color: palette.primary, fontSize: 13, fontWeight: '600' }}>返回</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  empty: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingVertical: 28,
    alignItems: 'center',
    gap: 6,
  },
  row: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 11 },
});
