import * as Haptics from 'expo-haptics';
import { Hand, ShieldCheck } from 'lucide-react-native';
import { MotiView } from 'moti';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import type { TakeoverCardPayload } from '@/src/types/muse';

/**
 * "Muse has stopped and you need to do this one yourself."
 *
 * Raised when automation hits something it must not try to get past: a payment
 * password, an SMS code, a captcha. The card is loud about *why* it stopped,
 * because an agent that silently gives up on a half-finished task is worse than
 * one that never started.
 *
 * Deliberately has no "retry" button — the only paths are "I did it, continue"
 * and "cancel the task". A retry would invite the model to re-attempt exactly
 * the screen it was told to avoid.
 */

type Props = {
  card: TakeoverCardPayload;
  onResumed: () => void;
  onCancelled: () => void;
};

export function TakeoverCard({ card, onResumed, onCancelled }: Props) {
  const palette = useFlatPalette();

  if (card.status !== 'pending') {
    const resumed = card.status === 'resolved';
    return (
      <View
        style={[
          styles.receipt,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <ShieldCheck size={15} color={resumed ? palette.success : palette.textTertiary} />
        <Text numberOfLines={1} style={[styles.receiptText, { color: palette.textSecondary }]}>
          {resumed ? `已接管并继续 · ${card.title}` : `已取消 · ${card.title}`}
        </Text>
      </View>
    );
  }

  return (
    <MotiView
      from={{ opacity: 0, translateY: 6 }}
      animate={{ opacity: 1, translateY: 0 }}
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.warning }]}
    >
      <View style={styles.header}>
        <Hand size={16} color={palette.warning} />
        <Text style={[styles.title, { color: palette.text }]}>{card.title}</Text>
      </View>

      <Text style={[styles.reason, { color: palette.textSecondary }]}>{card.reason}</Text>

      {card.targetApp ? (
        <View style={[styles.inset, { backgroundColor: palette.surfaceAlt }]}>
          <Text style={{ color: palette.textSecondary, fontSize: 12 }}>目标应用</Text>
          <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '500' }}>
            {card.targetApp}
          </Text>
        </View>
      ) : null}

      {card.resumeHint ? (
        <Text style={[styles.hint, { color: palette.textTertiary }]}>{card.resumeHint}</Text>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            onCancelled();
          }}
          style={[styles.secondary, { backgroundColor: palette.surfaceAlt }]}
        >
          <Text style={{ color: palette.textSecondary, fontSize: 13, fontWeight: '600' }}>
            取消任务
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            onResumed();
          }}
          style={[styles.primary, { backgroundColor: palette.primary }]}
        >
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
            我已处理，继续
          </Text>
        </Pressable>
      </View>
    </MotiView>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.card,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 8,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700', flex: 1 },
  reason: { fontSize: 13, lineHeight: 19 },
  inset: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderRadius: FlatRadii.control,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  hint: { fontSize: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  secondary: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: FlatRadii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: FlatRadii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
});
