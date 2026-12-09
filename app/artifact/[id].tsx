import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { ArrowLeft, History, Share2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors } from '@/src/theme/tokens';

/**
 * Artifact viewer.
 *
 * There is no built-in demo content: an artifact either exists on the server or
 * the screen says it is missing. The previous version shipped three hardcoded
 * dashboards, so a user could open a "budget tracker" they never asked for and
 * never see their own data.
 */

type ArtifactDetail = {
  id: string;
  title: string;
  type: string;
  summary: string;
  htmlContent?: string;
  fileUrl?: string;
  goalId?: string;
  updatedAt: string;
};

/** Wraps generated body content in the shell shared by all artifacts. */
function buildHtml(
  title: string,
  subtitle: string,
  body: string,
  dark: boolean,
  hasFile: boolean,
): string {
  const bg = dark ? '#0B0C0F' : '#F6F7F9';
  const surface = dark ? '#181B22' : '#FFFFFF';
  const border = dark ? '#262B36' : '#EAECEF';
  const text = dark ? '#F3F5F8' : '#111318';
  const muted = dark ? '#9CA3AF' : '#5B6270';
  const accent = dark ? '#3B82F6' : '#0064E0';
  const accentSoft = dark ? '#172554' : '#EBF3FF';

  if (hasFile) return body || `<!doctype html><html><body></body></html>`;

  // Agent artifacts are sometimes complete documents; never nest one <html>
  // inside another, only wrap shell fragments.
  const isFullDocument = /<html[\s>]/i.test(body);
  if (isFullDocument) return body;

  return `<!doctype html>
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
      .row span:last-child { text-align: right; }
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
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : ''}
    ${body}
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function ArtifactViewerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const artifacts = useMuseStore((s) => s.artifacts);

  const cached = artifacts.find((item) => item.id === id);
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  // Local undo stack; each reverted body is pushed back through the server.
  const [versions, setVersions] = useState<string[]>([]);

  // The library list is only a summary; the body comes from the detail route.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    void apiFetch<ArtifactDetail>(`/v1/artifacts/${id}`)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('[artifact] load failed', error);
        setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const title = detail?.title ?? cached?.title ?? 'Artifact';
  const subtitle = detail?.summary ?? cached?.summary ?? '';
  const body = detail?.htmlContent ?? '';
  const hasFile = Boolean(detail?.fileUrl) && !body;

  const html = useMemo(
    () => buildHtml(title, subtitle, body, scheme === 'dark', hasFile),
    [title, subtitle, body, scheme, hasFile],
  );

  async function persistBody(nextHtml: string) {
    await apiFetch<ArtifactDetail>(`/v1/artifacts/${id}`, {
      method: 'PATCH',
      body: { htmlContent: nextHtml },
    });
  }

  /**
   * Edits append an annotation card rather than pretending to rewrite the
   * document. Real content changes go through the agent, which has both the
   * artifact and the user's intent; this input is for notes that must persist.
   */
  async function applyModification() {
    const value = prompt.trim();
    if (!value || !detail || saving) return;

    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const previous = body;

    try {
      // Ask the agent to rewrite the document. The old implementation appended
      // a "备注" div, which looked like an edit but never changed anything the
      // user could see in the rendered artifact.
      const updated = await apiFetch<{ htmlContent?: string; updatedAt?: string }>(
        `/v1/artifacts/${detail.id}/rewrite`,
        { method: 'POST', body: { instruction: value }, timeoutMs: 90_000 },
      );
      const next = updated.htmlContent ?? previous;
      setVersions((current) => [previous, ...current].slice(0, 10));
      setDetail({
        ...detail,
        htmlContent: next,
        updatedAt: updated.updatedAt ?? new Date().toISOString(),
      });
      setPrompt('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('修改失败', error instanceof Error ? error.message : '请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  async function revert() {
    const previous = versions[0];
    if (previous === undefined || !detail) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSaving(true);
    try {
      await persistBody(previous);
      setVersions((current) => current.slice(1));
      setDetail({ ...detail, htmlContent: previous, updatedAt: new Date().toISOString() });
    } catch (error) {
      Alert.alert('回退失败', error instanceof Error ? error.message : '请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  /** Writes the rendered document to cache so the OS share sheet can take it. */
  async function share() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!detail) return;

    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('无法分享', '当前设备不支持系统分享');
        return;
      }

      const safeName = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'artifact';
      // expo-file-system v58 replaced the string-URI helpers with File objects;
      // the cache directory is where a shareable temp file belongs.
      const target = new File(Paths.cache, `${safeName}.html`);
      target.write(html);
      await Sharing.shareAsync(target.uri, {
        mimeType: 'text/html',
        dialogTitle: `分享「${title}」`,
        UTI: 'public.html',
      });
    } catch (error) {
      Alert.alert('导出失败', error instanceof Error ? error.message : '请稍后重试');
    }
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center, { backgroundColor: palette.bgCanvas }]}>
        <Text style={{ color: palette.textSecondary }}>加载中…</Text>
      </View>
    );
  }

  if (notFound || !detail) {
    return (
      <View style={[styles.container, { backgroundColor: palette.bgCanvas }]}>
        <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
          <Pressable
            onPress={() => router.back()}
            style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
            <ArrowLeft size={20} color={palette.textPrimary} />
          </Pressable>
          <Text style={[styles.title, { color: palette.textPrimary }]}>Artifact</Text>
        </View>
        <View style={[styles.center, { flex: 1, padding: 32, gap: 8 }]}>
          <Text style={{ color: palette.textPrimary, fontSize: 15, fontWeight: '600' }}>
            这个 Artifact 不存在
          </Text>
          <Text style={{ color: palette.textSecondary, textAlign: 'center', fontSize: 13 }}>
            它可能已被删除。可以在资产库里看看其它内容。
          </Text>
        </View>
      </View>
    );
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
            disabled={saving}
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

      {body ? (
        <WebView
          key={`${scheme}-${detail.updatedAt}`}
          source={{ html }}
          originWhitelist={['about:blank']}
          onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:')}
          style={styles.webview}
        />
      ) : detail.fileUrl ? (
        <WebView key={scheme} source={{ uri: detail.fileUrl }} style={styles.webview} />
      ) : (
        <View style={[styles.center, { flex: 1, padding: 32, gap: 8 }]}>
          <Text style={{ color: palette.textPrimary, fontSize: 15, fontWeight: '600' }}>
            这个 Artifact 还没有内容
          </Text>
          <Text style={{ color: palette.textSecondary, textAlign: 'center', fontSize: 13 }}>
            让 Muse 生成一版，或在下方加一条备注。
          </Text>
        </View>
      )}

      <View style={[styles.composer, { borderTopColor: palette.borderSubtle }]}>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="加一条备注…"
          placeholderTextColor={palette.textTertiary}
          style={[
            styles.input,
            { backgroundColor: palette.bgSurfaceElevated, color: palette.textPrimary },
          ]}
          onSubmitEditing={applyModification}
          returnKeyType="send"
          editable={!saving}
        />
        <Pressable
          disabled={saving}
          onPress={applyModification}
          style={[
            styles.send,
            { backgroundColor: palette.accentPrimary, opacity: saving ? 0.6 : 1 },
          ]}>
          <Text style={styles.sendText}>{saving ? '…' : '保存'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: {
    paddingTop: 56,
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
