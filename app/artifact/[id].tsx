import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { History, Share2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { alertDialog } from '@/src/components/sheets/ConfirmSheet';
import {
  FieldInput,
  IconButton,
  PageHeader,
  PrimaryButton,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';

/**
 * 产物全屏预览 — a thin header, the artifact itself, and one quiet composer.
 *
 * The artifact body is a sandboxed document; only about:blank navigation is
 * allowed. Editing goes through the agent's rewrite route, and every rewrite is
 * undoable from the header.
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
function buildHtml(title: string, subtitle: string, body: string, dark: boolean, hasFile: boolean): string {
  const bg = dark ? '#0B0C0F' : '#F6F7F9';
  const surface = dark ? '#13161D' : '#FFFFFF';
  const border = dark ? '#252A36' : '#EAECEF';
  const text = dark ? '#F3F5F8' : '#111318';
  const muted = dark ? '#A1A9B8' : '#5B6270';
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
      body { font-family: -apple-system, system-ui, sans-serif; margin: 0; padding: 20px; background: ${bg}; color: ${text}; font-size: 14.5px; line-height: 1.5; }
      h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.7px; }
      p.sub { color: ${muted}; font-size: 13px; margin: 0 0 18px; }
      .card { background: ${surface}; border-radius: 16px; padding: 14px 16px; margin-bottom: 12px; }
      .row { display: flex; justify-content: space-between; gap: 12px; padding: 13px 0; font-size: 14.5px; border-bottom: 1px solid ${border}; }
      .row:last-child { border-bottom: none; }
      .row span:first-child { color: ${muted}; }
      .row span:last-child { text-align: right; font-weight: 500; }
      .total { font-weight: 700; border-top: 1px solid ${border}; margin-top: 8px; padding-top: 12px; }
      .bar { height: 6px; border-radius: 999px; background: ${accentSoft}; overflow: hidden; margin-top: 10px; }
      .bar > div { height: 100%; background: ${accent}; }
      .chip { display: inline-block; background: ${accentSoft}; color: ${accent}; border-radius: 999px; padding: 4px 10px; font-size: 13px; margin-right: 6px; }
      .check { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 14.5px; }
      .box { width: 16px; height: 16px; border-radius: 5px; border: 1px solid ${border}; display: inline-block; }
      .box.on { background: ${accent}; border-color: ${accent}; }
      button, a { font: inherit; }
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
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const artifacts = useMuseStore((s) => s.artifacts);

  const cached = artifacts.find((item) => item.id === id);
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [saving, setSaving] = useState(false);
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
  const body = restorePII(detail?.htmlContent ?? '');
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
   * Edits ask the agent to rewrite the document. Appending a local note looked
   * like an edit but never changed what the user saw.
   */
  async function applyModification() {
    const value = prompt.trim();
    if (!value || !detail || saving) return;

    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const previous = body;

    try {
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
      void alertDialog({
        title: '修改失败',
        message: error instanceof Error ? error.message : '请稍后重试',
      });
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
      void alertDialog({
        title: '回退失败',
        message: error instanceof Error ? error.message : '请稍后重试',
      });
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
        void alertDialog({ title: '无法分享', message: '当前设备不支持系统分享' });
        return;
      }
      const safeName = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'artifact';
      const target = new File(Paths.cache, `${safeName}.html`);
      target.write(html);
      await Sharing.shareAsync(target.uri, {
        mimeType: 'text/html',
        dialogTitle: `分享「${title}」`,
        UTI: 'public.html',
      });
    } catch (error) {
      void alertDialog({
        title: '导出失败',
        message: error instanceof Error ? error.message : '请稍后重试',
      });
    }
  }

  const header = (
    <PageHeader
      left="back"
      title={loading ? '产物预览' : title}
      bordered
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          {versions.length > 0 ? (
            <IconButton onPress={revert} accessibilityLabel="回退上一版">
              <History size={18} color={palette.textPrimary} />
            </IconButton>
          ) : null}
          <IconButton onPress={share} accessibilityLabel="分享">
            <Share2 size={18} color={palette.textPrimary} />
          </IconButton>
          <TextButton label="追问" onPress={sheets.openSideChat} style={{ paddingHorizontal: 6 }} />
        </View>
      }
    />
  );

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
        {header}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>加载中…</Text>
        </View>
      </View>
    );
  }

  if (notFound || !detail) {
    return (
      <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
        {header}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 6 }}>
          <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>这个 Artifact 不存在</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary, textAlign: 'center' }]}>
            它可能已被删除。可以在资产库里看看其它内容。
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
      {header}

      {body ? (
        <WebView
          key={`${scheme}-${detail.updatedAt}`}
          source={{ html }}
          originWhitelist={['about:blank']}
          onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:')}
          style={{ flex: 1, backgroundColor: 'transparent' }}
        />
      ) : detail.fileUrl ? (
        <WebView key={scheme} source={{ uri: detail.fileUrl }} style={{ flex: 1 }} />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 6 }}>
          <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>这个 Artifact 还没有内容</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary, textAlign: 'center' }]}>
            让 Muse 生成一版，或在下方加一条备注。
          </Text>
        </View>
      )}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 28,
          borderTopWidth: 1,
          borderTopColor: palette.borderSubtle,
        }}>
        <View style={{ flex: 1 }}>
          <FieldInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="告诉 Muse 怎么改…"
            onSubmitEditing={() => void applyModification()}
            returnKeyType="send"
            editable={!saving}
          />
        </View>
        <PrimaryButton
          label={saving ? '…' : '保存'}
          disabled={!prompt.trim() || saving}
          onPress={() => void applyModification()}
          style={{ paddingHorizontal: 18 }}
        />
      </View>
    </View>
  );
}
