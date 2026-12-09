import * as Haptics from 'expo-haptics';
import { Check, CheckCircle2, SlidersHorizontal, X } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { restorePII } from '@/src/ai/local/piiRedaction';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import type { ChoiceCardPayload, ChoiceCardOption } from '@/src/types/muse';

/**
 * Zero-risk disambiguation card.
 *
 * Replaces "1. 张伟A 2. 张伟B，你选哪一个？" — typing a number on a phone to answer
 * a question the app already understands is a needless tax.
 *
 * Visually distinct from the approval card on purpose. If a choice and a
 * "send this SMS to a real person" confirmation looked the same, the confirm
 * tap would stop carrying weight exactly when it matters.
 *
 * Collapses to one line once decided (spec 铁律 1) so an answered card does not
 * sit on half the screen for the rest of the conversation.
 */

type Props = {
  card: ChoiceCardPayload;
  onChoose: (option: ChoiceCardOption) => void;
  onFreeText: () => void;
};

export function ChoiceCard({ card, onChoose, onFreeText }: Props) {
  const palette = useFlatPalette();
  const [selected, setSelected] = useState<string[]>([]);

  // Settled, skipped and expired states all render as the compact receipt.
  const collapsed = card.status !== 'pending' && card.status !== 'submitting';

  if (collapsed) {
    const skipped = card.status === 'superseded' || card.status === 'expired';
    const Icon = skipped ? SlidersHorizontal : CheckCircle2;
    const text =
      card.resolvedSummary ??
      (skipped ? `已跳过 · ${restorePII(card.title)}` : `已选择 · ${restorePII(card.title)}`);

    return (
      <View
        style={[
          styles.receipt,
          {
            backgroundColor: palette.surface,
            borderColor: palette.border,
            opacity: skipped ? 0.55 : 1,
          },
        ]}
      >
        <Icon size={15} color={skipped ? palette.textTertiary : palette.success} />
        <Text
          numberOfLines={1}
          style={[styles.receiptText, { color: palette.textSecondary }]}
        >
          {text}
        </Text>
        {skipped ? (
          <View style={[styles.skipTag, { borderColor: palette.border }]}>
            <Text style={[styles.skipTagText, { color: palette.textTertiary }]}>已跳过</Text>
          </View>
        ) : null}
      </View>
    );
  }

  const submitting = card.status === 'submitting';

  const pick = (option: ChoiceCardOption) => {
    if (submitting) return;
    void Haptics.selectionAsync();

    if (card.mode === 'single') {
      // One tap submits: a choice card must never cost two taps.
      onChoose(option);
      return;
    }
    setSelected((current) =>
      current.includes(option.id)
        ? current.filter((id) => id !== option.id)
        : [...current, option.id],
    );
  };

  const confirmMulti = () => {
    if (submitting || selected.length === 0) return;
    const first = card.options.find((option) => option.id === selected[0]);
    if (first) onChoose(first);
  };

  return (
    <MotiView
      from={{ opacity: 0, translateY: 6 }}
      animate={{ opacity: 1, translateY: 0 }}
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Text style={[styles.title, { color: palette.text }]}>{restorePII(card.title)}</Text>
      {card.subtitle ? (
        <Text style={[styles.subtitle, { color: palette.textSecondary }]}>{restorePII(card.subtitle)}</Text>
      ) : null}

      <AnimatePresence>
        <View style={styles.options}>
          {card.options.map((option, index) => {
            const isSelected = selected.includes(option.id);
            return (
              <Pressable
                key={option.id}
                testID={`choice-option-${index}`}
                onPress={() => pick(option)}
                disabled={submitting}
                style={({ pressed }) => [
                  styles.option,
                  {
                    backgroundColor: isSelected ? palette.primarySoft : 'transparent',
                    borderColor: isSelected ? palette.primary : palette.border,
                    opacity: submitting ? 0.6 : pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View style={styles.optionMain}>
                  <View style={styles.optionTitleRow}>
                    <Text style={[styles.optionLabel, { color: palette.text }]}>
                      {restorePII(option.label)}
                    </Text>
                    {option.badge ? (
                      <View style={[styles.badge, { backgroundColor: palette.primarySoft }]}>
                        <Text style={[styles.badgeText, { color: palette.primary }]}>
                          {option.badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {option.description ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.optionDesc, { color: palette.textTertiary }]}
                    >
                      {restorePII(option.description)}
                    </Text>
                  ) : null}
                </View>
                {/* Multi-select shows its state explicitly; single-select
                    submits on tap, so a checkmark there would be a lie. */}
                {card.mode === 'multi' && isSelected ? (
                  <Check size={16} color={palette.primary} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </AnimatePresence>

      {card.mode === 'multi' ? (
        <Pressable
          testID="choice-submit"
          onPress={confirmMulti}
          disabled={submitting || selected.length === 0}
          style={[
            styles.primary,
            {
              backgroundColor: selected.length === 0 ? palette.surfaceAlt : palette.primary,
            },
          ]}
        >
          <Text style={styles.primaryText}>
            {submitting ? '提交中…' : `确认选择${selected.length > 0 ? `（${selected.length}）` : ''}`}
          </Text>
        </Pressable>
      ) : null}

      {/* Always offer the way out. Without it the only escape from a wrong
          option set is typing, which is what this card exists to avoid. */}
      {card.allowFreeText ? (
        <Pressable onPress={onFreeText} disabled={submitting} style={styles.freeText}>
          <X size={13} color={palette.textTertiary} />
          <Text style={[styles.freeTextLabel, { color: palette.textTertiary }]}>
            都不是 / 直接输入
          </Text>
        </Pressable>
      ) : null}
    </MotiView>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.card,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 6,
  },
  title: { fontSize: 15, fontWeight: '600' },
  subtitle: { fontSize: 13, lineHeight: 18 },
  options: { gap: 8, marginTop: 6 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.control,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  optionMain: { flex: 1, gap: 2 },
  optionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  optionLabel: { fontSize: 14, fontWeight: '500' },
  optionDesc: { fontSize: 12 },
  badge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: '600' },
  primary: {
    marginTop: 8,
    height: 44,
    borderRadius: FlatRadii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  freeText: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 },
  freeTextLabel: { fontSize: 12 },
  receipt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  receiptText: { flex: 1, fontSize: 13 },
  skipTag: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  skipTagText: { fontSize: 10 },
});
