import { Bookmark, MessageCircle } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';

export default function FeedScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const feed = useMuseStore((s) => s.feed);

  return (
    <ScrollView style={[styles.container, { backgroundColor: palette.bgSubtle }]} contentContainerStyle={styles.content}>
      <DrawerPageHeader />
      <Text style={[styles.title, { color: palette.textPrimary }]}>动态</Text>
      <Text style={[styles.subtitle, { color: palette.textSecondary }]}>Muse 为你整理的定时简报</Text>

      {feed.map((edition) => (
        <View key={edition.id} style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.edition, { color: palette.accentPrimary }]}>{edition.editionLabel}</Text>
            {!edition.isRead && <View style={[styles.unread, { backgroundColor: palette.statusRunning }]} />}
          </View>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{edition.title}</Text>
          {edition.summaryBullets.map((bullet) => (
            <View key={bullet} style={styles.bulletRow}>
              <View style={[styles.bullet, { backgroundColor: palette.textTertiary }]} />
              <Text style={[styles.bulletText, { color: palette.textSecondary }]}>{bullet}</Text>
            </View>
          ))}
          <View style={styles.actions}>
            <View style={styles.action}>
              <MessageCircle size={15} color={palette.textSecondary} />
              <Text style={[styles.actionText, { color: palette.textSecondary }]}>追问 Muse</Text>
            </View>
            <View style={styles.action}>
              <Bookmark size={15} color={palette.textSecondary} />
              <Text style={[styles.actionText, { color: palette.textSecondary }]}>收藏</Text>
            </View>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4, marginBottom: Spacing.md },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginBottom: Spacing.md },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  edition: { ...Typography.caption },
  unread: { width: 8, height: 8, borderRadius: 4 },
  cardTitle: { ...Typography.cardTitle, marginTop: Spacing.sm, marginBottom: Spacing.sm },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, marginBottom: 6 },
  bullet: { width: 4, height: 4, borderRadius: 2, marginTop: 8 },
  bulletText: { ...Typography.bodyChat, flex: 1 },
  actions: { flexDirection: 'row', gap: Spacing.lg, marginTop: Spacing.md },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionText: { ...Typography.caption },
});
