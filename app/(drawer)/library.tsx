import { FileSpreadsheet, FileText, Globe, Image as ImageIcon, LayoutGrid, List } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';
import type { ArtifactRef } from '@/src/types/muse';

const filters = ['全部', '交互应用', '表格', '文档/PDF', '图片/媒体'] as const;

function ArtifactIcon({ type, color }: { type: ArtifactRef['type']; color: string }) {
  if (type === 'interactive_web') return <Globe size={22} color={color} />;
  if (type === 'spreadsheet') return <FileSpreadsheet size={22} color={color} />;
  if (type === 'media') return <ImageIcon size={22} color={color} />;
  return <FileText size={22} color={color} />;
}

export default function LibraryScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const artifacts = useMuseStore((s) => s.artifacts);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('全部');
  const [view, setView] = useState<'list' | 'grid'>('list');

  const visible = artifacts.filter((artifact) => {
    const matchesQuery = artifact.title.toLowerCase().includes(query.toLowerCase());
    const map: Record<string, ArtifactRef['type']> = { 交互应用: 'interactive_web', 表格: 'spreadsheet', '文档/PDF': 'document', '图片/媒体': 'media' };
    const matchesFilter = filter === '全部' || artifact.type === map[filter];
    return matchesQuery && matchesFilter;
  });

  return (
    <ScrollView style={[styles.container, { backgroundColor: palette.bgSubtle }]} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: palette.textPrimary }]}>资产库</Text>
        <View style={styles.viewToggle}>
          <Text
            onPress={() => setView('list')}
            style={[styles.viewButton, { backgroundColor: view === 'list' ? palette.accentSoft : 'transparent' }]}>
            <List size={16} color={view === 'list' ? palette.accentPrimary : palette.textTertiary} />
          </Text>
          <Text
            onPress={() => setView('grid')}
            style={[styles.viewButton, { backgroundColor: view === 'grid' ? palette.accentSoft : 'transparent' }]}>
            <LayoutGrid size={16} color={view === 'grid' ? palette.accentPrimary : palette.textTertiary} />
          </Text>
        </View>
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="搜索资产…"
        placeholderTextColor={palette.textTertiary}
        style={[styles.search, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle, color: palette.textPrimary }]}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters}>
        {filters.map((item) => (
          <Text
            key={item}
            onPress={() => setFilter(item)}
            style={[styles.filterChip, { backgroundColor: filter === item ? palette.accentSoft : palette.bgSurface, borderColor: palette.borderSubtle, color: filter === item ? palette.accentPrimary : palette.textSecondary }]}>
            {item}
          </Text>
        ))}
      </ScrollView>

      <View style={view === 'grid' ? styles.grid : undefined}>
        {visible.map((artifact) => (
          <View
            key={artifact.id}
            style={[
              styles.card,
              view === 'grid' && styles.cardGrid,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}>
            <View style={[styles.iconWrap, { backgroundColor: palette.accentSoft }]}>
              <ArtifactIcon type={artifact.type} color={palette.accentPrimary} />
            </View>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{artifact.title}</Text>
              <Text style={[styles.cardCaption, { color: palette.textSecondary }]}>{artifact.summary}</Text>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.md },
  title: { ...Typography.pageTitle },
  viewToggle: { flexDirection: 'row', gap: 2, backgroundColor: '#F1F3F6', borderRadius: Radius.pill, padding: 2 },
  viewButton: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  cardGrid: { width: '48%', flexDirection: 'column', marginBottom: 0 },
  search: { borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, ...Typography.bodyChat },
  filters: { marginVertical: Spacing.md },
  filterChip: { borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: 6, marginRight: Spacing.sm, ...Typography.caption },
  card: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginBottom: Spacing.md },
  iconWrap: { width: 44, height: 44, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  cardBody: { flex: 1 },
  cardTitle: { ...Typography.cardTitle },
  cardCaption: { ...Typography.caption, marginTop: 4 },
});
