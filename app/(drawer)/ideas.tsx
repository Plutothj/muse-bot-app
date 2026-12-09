import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import { DrawerPageHeader } from '@/src/components/navigation/DrawerPageHeader';
import { useMuseStore } from '@/src/store/useMuseStore';
import { MotionPresets } from '@/src/theme/motion';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';
import type { IdeaCard } from '@/src/types/muse';

const categories = ['全部', '每日 DAILY', '效率', '财务', '健康', '购物'] as const;

const CATEGORY_MAP: Record<string, string> = {
  效率: 'productivity',
  财务: 'finance',
  健康: 'health',
  购物: 'shopping',
};

export default function IdeasScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const ideas = useMuseStore((s) => s.ideas);
  const dismissIdea = useMuseStore((s) => s.dismissIdea);
  const addIdea = useMuseStore((s) => s.addIdea);
  const addMessage = useMuseStore((s) => s.addMessage);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const [category, setCategory] = useState<(typeof categories)[number]>('全部');
  const [undoIdea, setUndoIdea] = useState<IdeaCard | null>(null);

  function dismiss(idea: IdeaCard) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    dismissIdea(idea.id);
    setUndoIdea(idea);
  }

  /**
   * The undo bar is a 4-second window, then it closes itself.
   *
   * Leaving it on screen indefinitely made it look like a permanent offer; the
   * bar reappears (and the timer restarts) for each newly dismissed idea.
   */
  useEffect(() => {
    if (!undoIdea) return;
    const timer = setTimeout(() => setUndoIdea(null), 4000);
    return () => clearTimeout(timer);
  }, [undoIdea]);

  function runIdea(idea: IdeaCard) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    dismissIdea(idea.id);
    // Inject the task so the agent starts working instead of just navigating.
    addMessage({
      id: `idea-${idea.id}-${Date.now()}`,
      threadId: 'main',
      role: 'user',
      kind: 'text',
      content: idea.promptToRun,
      createdAt: new Date().toISOString(),
      deliveryState: 'sent',
    });
    setActiveThread('main');
    router.navigate('/' as never);
  }

  const visible = ideas.filter((idea) => {
    if (category === '全部') return true;
    if (category === '每日 DAILY') return idea.isDaily;
    return idea.category === CATEGORY_MAP[category];
  });

  return (
    <View style={[styles.container, { backgroundColor: palette.bgSubtle }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <DrawerPageHeader />
        <Text style={[styles.title, { color: palette.textPrimary }]}>想法</Text>
        <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
          Muse 根据你的上下文主动发现的机会
        </Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters}>
          {categories.map((item) => (
            <Pressable
              key={item}
              onPress={() => setCategory(item)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: category === item ? palette.accentSoft : palette.bgSurface,
                  borderColor: palette.borderSubtle,
                },
              ]}>
              <Text
                style={[
                  styles.filterText,
                  { color: category === item ? palette.accentPrimary : palette.textSecondary },
                ]}>
                {item}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {visible.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={[styles.emptyTitle, { color: palette.textSecondary }]}>
              暂时没有新想法
            </Text>
            <Text style={[styles.emptyBody, { color: palette.textTertiary }]}>
              Muse 会在有值得做的事时提醒你
            </Text>
          </View>
        ) : null}

        <AnimatePresence>
          {visible.map((idea) => (
            <SwipeableIdeaCard
              key={idea.id}
              idea={idea}
              palette={palette}
              onRun={() => runIdea(idea)}
              onDismiss={() => dismiss(idea)}
            />
          ))}
        </AnimatePresence>
      </ScrollView>

      <AnimatePresence>
        {undoIdea ? (
          <MotiView
            key="undo"
            from={{ opacity: 0, translateY: 60 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: 60 }}
            transition={MotionPresets.springSmooth}
            style={[styles.undoToast, { backgroundColor: palette.textPrimary }]}>
            <Text style={[styles.undoText, { color: palette.bgCanvas }]} numberOfLines={1}>
              已忽略「{undoIdea.title}」
            </Text>
            <Pressable
              onPress={() => {
                addIdea(undoIdea);
                setUndoIdea(null);
              }}>
              <Text style={[styles.undoAction, { color: palette.accentSoft }]}>撤销</Text>
            </Pressable>
          </MotiView>
        ) : null}
      </AnimatePresence>
    </View>
  );
}

const SWIPE_THRESHOLD = -96;

function SwipeableIdeaCard({
  idea,
  palette,
  onRun,
  onDismiss,
}: {
  idea: IdeaCard;
  palette: Palette;
  onRun: () => void;
  onDismiss: () => void;
}) {
  const translateX = useSharedValue(0);
  const opacity = useSharedValue(1);

  function commitDismiss() {
    onDismiss();
  }

  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .onUpdate((event) => {
      // Only allow leftward drags; rightward is rubber-banded away.
      translateX.value = Math.min(0, event.translationX);
      opacity.value = 1 + translateX.value / 420;
    })
    .onEnd(() => {
      if (translateX.value < SWIPE_THRESHOLD) {
        translateX.value = withTiming(-420, { duration: 160 });
        opacity.value = withTiming(0, { duration: 160 }, (finished) => {
          if (finished) runOnJS(commitDismiss)();
        });
      } else {
        translateX.value = withTiming(0, { duration: 180 });
        opacity.value = withTiming(1, { duration: 180 });
      }
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
    opacity: opacity.value,
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={animatedStyle}>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
          ]}>
          <View style={styles.cardTop}>
            {idea.isDaily ? (
              <View style={[styles.dailyBadge, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.dailyText, { color: palette.accentPrimary }]}>DAILY</Text>
              </View>
            ) : (
              <View />
            )}
            <Text style={[styles.context, { color: palette.textTertiary }]} numberOfLines={1}>
              {idea.contextHint}
            </Text>
          </View>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{idea.title}</Text>
          <Text style={[styles.cardBody, { color: palette.textSecondary }]} numberOfLines={2}>
            {idea.description}
          </Text>
          <View style={styles.actions}>
            <Pressable
              onPress={onRun}
              style={[styles.runButton, { backgroundColor: palette.accentPrimary }]}>
              <Sparkles size={15} color="#FFFFFF" />
              <Text style={styles.runText}>交给我来做</Text>
            </Pressable>
            <Pressable onPress={onDismiss} style={styles.dismissButton}>
              <Text style={[styles.dismissText, { color: palette.textTertiary }]}>暂不需要</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: 120 },
  title: { ...Typography.pageTitle },
  subtitle: { ...Typography.caption, marginTop: 4, marginBottom: Spacing.md },
  filters: { marginBottom: Spacing.md },
  filterChip: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    marginRight: Spacing.sm,
  },
  filterText: { ...Typography.caption },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginBottom: Spacing.md },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dailyBadge: { paddingHorizontal: Spacing.sm, paddingVertical: 2, borderRadius: Radius.pill },
  dailyText: { ...Typography.caption },
  context: { ...Typography.caption, flex: 1, textAlign: 'right' },
  cardTitle: { ...Typography.cardTitle, marginTop: Spacing.sm },
  cardBody: { ...Typography.bodyChat, marginTop: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md },
  runButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  runText: { color: '#FFFFFF', ...Typography.caption, fontWeight: '600' },
  dismissButton: { paddingVertical: Spacing.sm },
  dismissText: { ...Typography.caption },
  emptyState: { alignItems: 'center', paddingVertical: 64, gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptyBody: { fontSize: 13 },
  undoToast: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    bottom: 28,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  undoText: { ...Typography.caption, flex: 1 },
  undoAction: { ...Typography.caption, fontWeight: '700' },
});
