import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Bookmark, MessageCircle } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';
import type { FeedEdition } from '@/src/types/muse';

export default function FeedScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const feed = useMuseStore((s) => s.feed);
  const markFeedRead = useMuseStore((s) => s.markFeedRead);
  const addArtifact = useMuseStore((s) => s.addArtifact);
  const addMessage = useMuseStore((s) => s.addMessage);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);

  function openChatWith(edition: FeedEdition) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    markFeedRead(edition.id);
    // Seed the main thread with the追问 prompt so the agent has context.
    addMessage({
      id: `feed-${edition.id}-${Date.now()}`,
      threadId: 'main',
      role: 'user',
      kind: 'text',
      content: `关于「${edition.title}」这份简报，我想再了解：`,
      createdAt: new Date().toISOString(),
      deliveryState: 'sent',
    });
    setActiveThread('main');
    router.navigate('/' as never);
  }

  function saveToLibrary(edition: FeedEdition) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    markFeedRead(edition.id);
    addArtifact({
      id: `feed-artifact-${edition.id}`,
      title: edition.title,
      type: 'document',
      summary: edition.summaryBullets.join(' · ').slice(0, 120),
      updatedAt: new Date().toISOString(),
    });
    // Persist the artifact: the local addArtifact alone is lost on the next
    // server sync, which made 收藏 look like it worked and then forget.
    void apiFetch('/v1/artifacts', {
      method: 'POST',
      body: {
        id: `feed-artifact-${edition.id}`,
        title: edition.title,
        type: 'document',
        summary: edition.summaryBullets.join(' · ').slice(0, 120),
      },
    }).catch((error) => console.warn('[feed] save artifact failed', error));
    // Also mark read server-side so the badge clears across devices.
    void apiFetch(`/v1/feed/${edition.id}`, {
      method: 'PATCH',
      body: { isRead: true },
    }).catch(() => undefined);
    router.navigate('/library' as never);
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bgSubtle }]}
      contentContainerStyle={styles.content}>
      <DrawerPageHeader />
      <Text style={[styles.title, { color: palette.textPrimary }]}>动态</Text>
      <Text style={[styles.subtitle, { color: palette.textSecondary }]}>Muse 为你整理的定时简报</Text>

      {feed.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: palette.textSecondary }]}>
            还没有简报
          </Text>
          <Text style={[styles.emptyBody, { color: palette.textTertiary }]}>
            定时简报会在这里按时间归档
          </Text>
        </View>
      ) : null}

      {feed.map((edition) => (
        <Pressable
          key={edition.id}
          onPress={() => markFeedRead(edition.id)}
          style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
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
            <Pressable onPress={() => openChatWith(edition)} style={styles.action}>
              <MessageCircle size={15} color={palette.accentPrimary} />
              <Text style={[styles.actionText, { color: palette.accentPrimary }]}>追问 Muse</Text>
            </Pressable>
            <Pressable onPress={() => saveToLibrary(edition)} style={styles.action}>
              <Bookmark size={15} color={palette.textSecondary} />
              <Text style={[styles.actionText, { color: palette.textSecondary }]}>收藏</Text>
            </Pressable>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4, marginBottom: Spacing.md },
  emptyState: { alignItems: 'center', paddingVertical: 64, gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptyBody: { fontSize: 13 },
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
  actionText: { ...Typography.caption, fontWeight: '600' },
});
