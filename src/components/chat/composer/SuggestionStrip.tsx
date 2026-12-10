import * as Haptics from 'expo-haptics';
import { CornerDownRight, Sparkles, X } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type {
  ComposerSuggestionItem,
  ComposerSuggestionMode,
} from '@/src/ai/local/composerSuggestionsEngine';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';

type Props = {
  items: ComposerSuggestionItem[];
  mode: ComposerSuggestionMode;
  onSelect: (item: ComposerSuggestionItem) => void;
  onDismiss?: () => void;
};

/**
 * Pressable with a static style array: the `({ pressed }) => …` callback form
 * drops the layout on this RN build and collapsed the pills.
 */
function SuggestionPill({
  item,
  mode,
  onPress,
}: {
  item: ComposerSuggestionItem;
  mode: ComposerSuggestionMode;
  onPress: () => void;
}) {
  const palette = useFlatPalette();
  const [pressed, setPressed] = useState(false);

  return (
    <Pressable
      testID={`composer-suggestion-pill-${item.id}`}
      accessibilityRole="button"
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[
        styles.pill,
        {
          backgroundColor: pressed ? palette.primarySoft : palette.surface,
          borderColor: pressed ? palette.primary : palette.border,
        },
      ]}>
      {mode === 'follow_up' ? (
        <CornerDownRight size={13} color={palette.primary} />
      ) : (
        <Sparkles size={13} color={palette.primary} />
      )}
      <Text numberOfLines={1} style={[styles.pillText, { color: palette.text }]}>
        {item.label}
      </Text>
    </Pressable>
  );
}

/**
 * Dual-state on-device suggestion strip rendered directly above the composer input.
 * - `contextual`: empty/idle state prompts grounded in local sensors/time/clipboard.
 * - `follow_up`: one-tap follow-up pills generated locally right after a cloud reply.
 */
export function SuggestionStrip({ items, mode, onSelect, onDismiss }: Props) {
  const palette = useFlatPalette();

  return (
    <AnimatePresence>
      {items.length > 0 && (
        <MotiView
          key={`suggestion-strip-${mode}`}
          testID="composer-suggestion-strip"
          from={{ opacity: 0, translateY: 8 }}
          animate={{ opacity: 1, translateY: 0 }}
          exit={{ opacity: 0, translateY: 6 }}
          transition={MotionPresets.springSmooth}
          style={styles.wrapper}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}>
            {items.map((item) => (
              <SuggestionPill
                key={item.id}
                item={item}
                mode={mode}
                onPress={() => onSelect(item)}
              />
            ))}

            {onDismiss ? (
              <View style={styles.dismissWrap}>
                <Pressable
                  accessibilityLabel="收起建议"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onDismiss();
                  }}
                  style={[
                    styles.dismissBtn,
                    {
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                    },
                  ]}>
                  <X size={13} color={palette.textTertiary} />
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </MotiView>
      )}
    </AnimatePresence>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: 8,
  },
  scrollContent: {
    paddingHorizontal: 2,
    gap: 8,
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FlatRadii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 240,
  },
  pillText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    flexShrink: 1,
  },
  dismissWrap: {
    justifyContent: 'center',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: FlatRadii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
