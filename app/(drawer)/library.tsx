import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { queryKeys } from '@/src/api/queries';
import { uploadAttachment } from '@/src/api/upload';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  ListRow,
  PrimaryButton,
  Segmented,
  SpecPage,
  TextButton,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Typography } from '@/src/theme/tokens';
import type { ArtifactRef } from '@/src/types/muse';

/**
 * 个人资料库 — two tabs, hairline rows, no search chrome.
 *
 * Documents open the context-aware side chat; generated HTML opens the full
 * screen preview. That is the prototype's split between knowledge and tools.
 */

type Tab = 'docs' | 'artifacts';

const TABS: ReadonlyArray<{ key: Tab; label: string }> = [
  { key: 'docs', label: '个人文档' },
  { key: 'artifacts', label: 'HTML 产物' },
];

const TYPE_LABEL: Record<ArtifactRef['type'], string> = {
  document: '个人文档',
  pdf: 'PDF',
  spreadsheet: '表格',
  media: '媒体',
  interactive_web: '可交互 HTML',
};

export default function LibraryScreen() {
  const palette = useSpecPalette();
  const queryClient = useQueryClient();
  const artifacts = useMuseStore((s) => s.artifacts);
  const addArtifact = useMuseStore((s) => s.addArtifact);
  const requestComposerDraft = useMuseStore((s) => s.requestComposerDraft);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const markSpaceSeen = useMuseStore((s) => s.markSpaceSeen);
  const sheets = useSheetBus();
  const [tab, setTab] = useState<Tab>('docs');
  const [uploading, setUploading] = useState(false);
  const focusedRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      markSpaceSeen('library', useMuseStore.getState().artifacts.map((a) => a.id));
      void queryClient.invalidateQueries({ queryKey: queryKeys.library });
      return () => {
        focusedRef.current = false;
      };
    }, [markSpaceSeen, queryClient]),
  );

  useEffect(() => {
    if (focusedRef.current) {
      markSpaceSeen('library', artifacts.map((a) => a.id));
    }
  }, [artifacts, markSpaceSeen]);

  const docs = artifacts.filter((artifact) => artifact.type !== 'interactive_web');
  const interactive = artifacts.filter((artifact) => artifact.type === 'interactive_web');
  const visible = tab === 'docs' ? docs : interactive;

  function open(artifact: ArtifactRef) {
    if (artifact.type === 'interactive_web') {
      router.push({ pathname: '/artifact/[id]', params: { id: artifact.id } } as never);
      return;
    }
    sheets.openSideChat();
  }

  function referenceInChat(artifact: ArtifactRef) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const title = restorePII(artifact.title);
    const preview = restorePII(artifact.summary || TYPE_LABEL[artifact.type]);
    requestComposerDraft({
      threadId: 'main',
      text: `请结合《${title}》帮我：`,
      quote: {
        messageId: `doc:${artifact.id}`,
        role: 'agent',
        kind: 'document',
        title,
        previewText: preview,
        fullContext: `资料名称：${title}\n类型：${TYPE_LABEL[artifact.type]}\n摘要：${preview}${
          artifact.fileUrl ? `\n文件地址：${artifact.fileUrl}` : ''
        }`,
      },
      mentions: [
        {
          id: artifact.id,
          title,
          kind: 'artifact',
          fileUrl: artifact.fileUrl,
        },
      ],
    });
    setActiveThread('main');
    router.navigate('/' as never);
  }

  async function handleUpload() {
    if (uploading) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
      type: [
        'application/pdf',
        'text/*',
        'application/json',
        'application/vnd.openxmlformats-officedocument.*',
        'image/*',
      ],
    });
    if (result.canceled || !result.assets?.length) return;
    setUploading(true);
    let uploadedCount = 0;
    try {
      for (const asset of result.assets) {
        const mime = asset.mimeType ?? '';
        const lower = asset.name.toLowerCase();
        const kind: 'image' | 'pdf' | 'file' = mime.startsWith('image/')
          ? 'image'
          : mime === 'application/pdf' || lower.endsWith('.pdf')
            ? 'pdf'
            : 'file';
        const res = await uploadAttachment({
          uri: asset.uri,
          name: asset.name,
          kind,
          addToLibrary: true,
        });
        if (res?.artifact) {
          addArtifact(res.artifact);
          markSpaceSeen('library', useMuseStore.getState().artifacts.map((a) => a.id));
        }
        uploadedCount += 1;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.library });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(uploadedCount > 1 ? `已上传 ${uploadedCount} 份资料到个人资料库` : '已上传并收录到个人资料库');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '上传失败，请重试');
    } finally {
      setUploading(false);
    }
  }

  return (
    <SpecPage
      header={{
        right: (
          <TextButton
            label={uploading ? '上传中…' : '上传'}
            tone="accent"
            disabled={uploading}
            onPress={() => void handleUpload()}
            style={{ paddingHorizontal: 8 }}
          />
        ),
      }}
      title="个人资料库"
      subtitle="私有知识库文件与子智能体交付的交互产物">
      <Segmented items={TABS} value={tab} onChange={setTab} />

      {visible.length === 0 ? (
        <View style={{ paddingVertical: 48, alignItems: 'center', gap: 10 }}>
          <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>
            {tab === 'docs' ? '还没有个人文档' : '还没有 HTML 产物'}
          </Text>
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            {tab === 'docs' ? '上传 PDF / 文本 / 表格，或在对话中直接 @ 引用' : '子智能体交付的交互页面会收在这里'}
          </Text>
          {tab === 'docs' ? (
            <PrimaryButton
              label={uploading ? '上传中…' : '上传本地文件'}
              disabled={uploading}
              onPress={() => void handleUpload()}
              style={{ marginTop: 6, paddingHorizontal: 20 }}
            />
          ) : null}
        </View>
      ) : (
        <View>
          {visible.map((artifact, index) => (
            <ListRow
              key={artifact.id}
              last={index === visible.length - 1}
              title={restorePII(artifact.title)}
              description={`${TYPE_LABEL[artifact.type]} · ${restorePII(artifact.summary)}`}
              onPress={() => open(artifact)}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <TextButton
                    label="引用"
                    tone="accent"
                    onPress={() => referenceInChat(artifact)}
                  />
                  <ChevronRight size={16} color={palette.textTertiary} />
                </View>
              }
              titleStyle={{ fontWeight: '600' }}
            />
          ))}
        </View>
      )}
    </SpecPage>
  );
}
