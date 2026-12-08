import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { MotionPresets } from '@/src/theme/motion';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';
import type { IdeaCard } from '@/src/types/muse';

const categories = ['全部', '每日 DAILY', '效率', '财务', '健康', '购物'] as const;

export default function IdeasScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const ideas = useMuseStore((s) => s.ideas);
  const dismissIdea = useMuseStore((s) => s.dismissIdea);
  const addIdea = useMuseStore((s) => s.addIdea);
  const [category, setCategory] = useState<(typeof categories)[number]>('全部');
  const [undoIdea, setUndoIdea] = useState<IdeaCard | null>(null);

  function dismiss(idea: IdeaCard) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    dismissIdea(idea.id);
    setUndoIdea(idea);
    setTimeout(() => setUndoIdea(null), 4500);
  }

  const visible = ideas.filter((idea) => {
    if (category === '全部') return true;
    if (category === '每日 DAILY') return idea.isDaily;
    const map: Record<string, string> = { 效率: 'productivity', 财务: 'finance', 健康: 'health', 购物: 'shopping' };
    return idea.category === map[category];
  });

  return (
    <ScrollView style={[styles.container, { backgroundColor: palette.bgSubtle }]} contentContainerStyle={styles.content}>
      <DrawerPageHeader />
      <Text style={[styles.title, { color: palette.textPrimary }]}>想法</Text>
      <Text style={[styles.subtitle, { color: palette.textSecondary }]}>Muse 根据你的上下文主动发现的机会</Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters}>
        {categories.map((item) => (
          <Pressable
            key={item}
            onPress={() => setCategory(item)}
            style={[styles.filterChip, { backgroundColor: category === item ? palette.accentSoft : palette.bgSurface, borderColor: palette.borderSubtle }]}>
            <Text style={[styles.filterText, { color: category === item ? palette.accentPrimary : palette.textSecondary }]}>{item}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {visible.map((idea) => (
        <View key={idea.id} style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
          <View style={styles.cardTop}>
            {idea.isDaily && (
              <View style={[styles.dailyBadge, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.dailyText, { color: palette.accentPrimary }]}>DAILY</Text>
              </View>
            )}
            <Text style={[styles.context, { color: palette.textTertiary }]}>{idea.contextHint}</Text>
          </View>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{idea.title}</Text>
          <Text style={[styles.cardBody, { color: palette.textSecondary }]}>{idea.description}</Text>
          <View style={styles.actions}>
            <Pressable
              onPress={() => {
                dismissIdea(idea.id);
                router.navigate('/' as never);
              }}
              style={[styles.runButton, { backgroundColor: palette.accentPrimary }]}>
              <Sparkles size={15} color="#FFFFFF" />
              <Text style={styles.runText}>交给我来做</Text>
            </Pressable>
            <Pressable onPress={() => dismiss(idea)} style={styles.dismissButton}>
              <Text style={[styles.dismissText, { color: palette.textTertiary }]}>暂不需要</Text>
            </Pressable>
          </View>
        </View>
      ))}

      <AnimatePresence>
        {undoIdea && (
          <MotiView
            key="undo"
            from={{ opacity: 0, translateY: 60 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: 60 }}
            transition={MotionPresets.springSmooth}
            style={[styles.undoToast, { backgroundColor: palette.textPrimary }]}>
            <Text style={[styles.undoText, { color: palette.bgCanvas }]}>已忽略「{undoIdea.title}」</Text>
            <Pressable
              onPress={() => {
                addIdea(undoIdea);
                setUndoIdea(null);
              }}>
              <Text style={[styles.undoAction, { color: palette.accentSoft }]}>撤销</Text>
            </Pressable>
          </MotiView>
        )}
      </AnimatePresence>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4, marginBottom: Spacing.md },
  filters: { marginBottom: Spacing.md },
  filterChip: { borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: 6, marginRight: Spacing.sm },
  filterText: { ...Typography.caption },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginBottom: Spacing.md },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dailyBadge: { paddingHorizontal: Spacing.sm, paddingVertical: 2, borderRadius: Radius.pill },
  dailyText: { ...Typography.caption },
  context: { ...Typography.caption },
  cardTitle: { ...Typography.cardTitle, marginTop: Spacing.sm },
  cardBody: { ...Typography.bodyChat, marginTop: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md },
  runButton: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm },
  runText: { color: '#FFFFFF', ...Typography.caption },
  dismissButton: { paddingVertical: Spacing.sm },
  dismissText: { ...Typography.caption },
  undoToast: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    bottom: 96,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  undoText: { ...Typography.caption, flex: 1 },
  undoAction: { ...Typography.caption, fontWeight: '700' },
});
