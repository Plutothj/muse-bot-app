import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { ArrowLeft, History, Share2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors } from '@/src/theme/tokens';

/** Wraps generated body content in the sandbox shell shared by all artifacts. */
function buildHtml(title: string, subtitle: string, body: string, dark: boolean): string {
  const bg = dark ? '#0B0C0F' : '#F6F7F9';
  const surface = dark ? '#181B22' : '#FFFFFF';
  const border = dark ? '#262B36' : '#EAECEF';
  const text = dark ? '#F3F5F8' : '#111318';
  const muted = dark ? '#9CA3AF' : '#5B6270';
  const accent = dark ? '#3B82F6' : '#0064E0';
  const accentSoft = dark ? '#172554' : '#EBF3FF';

  return `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body { font-family: -apple-system, system-ui, sans-serif; margin: 0; padding: 20px; background: ${bg}; color: ${text}; }
      h1 { font-size: 21px; margin: 0 0 4px; letter-spacing: -0.3px; }
      p.sub { color: ${muted}; font-size: 13px; margin: 0 0 18px; }
      .card { background: ${surface}; border: 1px solid ${border}; border-radius: 18px; padding: 15px; margin-bottom: 12px; }
      .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; }
      .row span:first-child { color: ${muted}; }
      .total { font-weight: 700; border-top: 1px solid ${border}; margin-top: 8px; padding-top: 12px; }
      .bar { height: 8px; border-radius: 999px; background: ${accentSoft}; overflow: hidden; margin-top: 10px; }
      .bar > div { height: 100%; background: ${accent}; }
      .chip { display: inline-block; background: ${accentSoft}; color: ${accent}; border-radius: 999px; padding: 4px 10px; font-size: 12px; margin-right: 6px; }
      .check { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 14px; }
      .box { width: 16px; height: 16px; border-radius: 5px; border: 1px solid ${border}; display: inline-block; }
      .box.on { background: ${accent}; border-color: ${accent}; }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    <p class="sub">${subtitle}</p>
    ${body}
  </body>
</html>`;
}

const EXPENSE_BODY = `
<div class="card">
  <div class="row"><span>餐饮</span><span>¥ 1,240</span></div>
  <div class="row"><span>交通</span><span>¥ 380</span></div>
  <div class="row"><span>订阅</span><span>¥ 268</span></div>
  <div class="row total"><span>本周合计</span><span>¥ 1,888</span></div>
  <div class="bar"><div style="width:64%"></div></div>
</div>
<div class="card">
  <span class="chip">餐饮 66%</span><span class="chip">交通 20%</span><span class="chip">订阅 14%</span>
</div>`;

const CHECKLIST_BODY = `
<div class="card">
  <div class="check"><span class="box on"></span><span>周三 10km 轻松跑</span></div>
  <div class="check"><span class="box on"></span><span>周五 400m × 6 间歇</span></div>
  <div class="check"><span class="box"></span><span>周日 18km 长距离</span></div>
  <div class="check"><span class="box"></span><span>赛前一周减量 30%</span></div>
</div>`;

const TRIP_BODY = `
<div class="card">
  <div class="row"><span>D1 · 3/28</span><span>抵达成田 · 新宿入住</span></div>
  <div class="row"><span>D2 · 3/29</span><span>上野公园 · 千鸟渊</span></div>
  <div class="row"><span>D3 · 3/30</span><span>目黑川夜樱</span></div>
  <div class="row"><span>D4 · 3/31</span><span>镰仓一日游</span></div>
  <div class="row"><span>D5 · 4/1</span><span>回程</span></div>
</div>
<div class="card"><span class="chip">已比价 3 家酒店</span><span class="chip">JR Pass 已核对</span></div>`;

function bodyFor(id: string): { title: string; subtitle: string; body: string } {
  if (id.includes('goal') || id.includes('run')) {
    return {
      title: '半马训练计划',
      subtitle: '由 Muse 根据你的配速与赛程生成',
      body: CHECKLIST_BODY,
    };
  }
  if (id.includes('trip') || id.includes('japan')) {
    return {
      title: '东京 5 日赏樱行程',
      subtitle: '含酒店比价与每日路线',
      body: TRIP_BODY,
    };
  }
  return {
    title: '2026 Q4 家庭开支追踪器',
    subtitle: '由 Muse 根据本周账单自动生成',
    body: EXPENSE_BODY,
  };
}

export default function ArtifactViewerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const artifacts = useMuseStore((s) => s.artifacts);

  const artifact = artifacts.find((item) => item.id === id);
  const fallback = useMemo(() => bodyFor(String(id ?? '')), [id]);
  const [body, setBody] = useState(fallback.body);
  const [prompt, setPrompt] = useState('');
  const [versions, setVersions] = useState<string[]>([]);

  const title = artifact?.title ?? fallback.title;
  const subtitle = artifact?.summary ?? fallback.subtitle;
  const html = useMemo(
    () => buildHtml(title, subtitle, body, scheme === 'dark'),
    [title, subtitle, body, scheme],
  );

  function applyModification() {
    const value = prompt.trim();
    if (!value) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    setVersions((current) => [body, ...current].slice(0, 5));
    // Local, deterministic patch: real edits come from the agent stream, but
    // this keeps the loop demoable without a backend.
    setBody(
      (current) =>
        `${current}<div class="card"><div class="row"><span>Muse 修改</span><span>${value}</span></div></div>`,
    );
    setPrompt('');
  }

  function revert() {
    if (versions.length === 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setBody(versions[0]);
    setVersions((current) => current.slice(1));
  }

  async function share() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('无法分享', '当前设备不支持系统分享');
        return;
      }
      // Sharing needs a file URI; expo-sharing can't push raw HTML strings.
      Alert.alert('导出 Artifact', '分享功能需要先生成文件，当前版本暂未接入文件导出。');
    } catch {
      Alert.alert('导出失败', '请稍后重试');
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: palette.bgCanvas }]}>
      <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
        <Pressable
          onPress={() => router.back()}
          style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
          <ArrowLeft size={20} color={palette.textPrimary} />
        </Pressable>
        <Text numberOfLines={1} style={[styles.title, { color: palette.textPrimary }]}>
          {title}
        </Text>
        {versions.length > 0 ? (
          <Pressable
            onPress={revert}
            style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
            <History size={18} color={palette.textPrimary} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={share}
          style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
          <Share2 size={18} color={palette.textPrimary} />
        </Pressable>
      </View>

      <WebView
        key={scheme}
        source={{ html }}
        originWhitelist={['about:blank']}
        onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:')}
        style={styles.webview}
      />

      <View style={[styles.composer, { borderTopColor: palette.borderSubtle }]}>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="告诉 Muse 要怎么修改…"
          placeholderTextColor={palette.textTertiary}
          style={[
            styles.input,
            { backgroundColor: palette.bgSurfaceElevated, color: palette.textPrimary },
          ]}
          onSubmitEditing={applyModification}
          returnKeyType="send"
        />
        <Pressable
          onPress={applyModification}
          style={[styles.send, { backgroundColor: palette.accentPrimary }]}>
          <Text style={styles.sendText}>修改</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingTop: 56,
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700' },
  webview: { flex: 1, backgroundColor: 'transparent' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, borderRadius: 9999, paddingHorizontal: 16, paddingVertical: 10 },
  send: { borderRadius: 9999, paddingHorizontal: 16, paddingVertical: 10 },
  sendText: { color: '#FFFFFF', fontWeight: '700' },
});
