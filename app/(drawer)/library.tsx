import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useSheetBus } from '@/src/components/sheets/sheetBus';
import {
  ListRow,
  Segmented,
  SpecPage,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { restorePII } from '@/src/ai/local/piiRedaction';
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
  const artifacts = useMuseStore((s) => s.artifacts);
  const sheets = useSheetBus();
  const [tab, setTab] = useState<Tab>('docs');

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

  return (
    <SpecPage title="个人资料库" subtitle="私有知识库文件与子智能体交付的交互产物">
      <Segmented items={TABS} value={tab} onChange={setTab} />

      {visible.length === 0 ? (
        <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
          <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>
            {tab === 'docs' ? '还没有个人文档' : '还没有 HTML 产物'}
          </Text>
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            {tab === 'docs' ? '把文件发给 Muse，它会建好索引' : '子智能体交付的交互页面会收在这里'}
          </Text>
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
              right={<ChevronRight size={16} color={palette.textTertiary} />}
              titleStyle={{ fontWeight: '600' }}
            />
          ))}
        </View>
      )}
    </SpecPage>
  );
}
