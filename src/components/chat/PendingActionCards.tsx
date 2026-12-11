import { ScrollView, StyleSheet, View } from 'react-native';

import { ChoiceCard } from '@/src/components/chat/ChoiceCard';
import { InputCard } from '@/src/components/chat/InputCard';
import { PermissionCard } from '@/src/components/chat/PermissionCard';
import { TakeoverCard } from '@/src/components/chat/TakeoverCard';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import {
  focusComposerForChoice,
  resolveChoiceCard,
  resolveTakeoverCard,
  skipInputCard,
  submitInputCard,
} from '@/src/services/choiceCards';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ChatMessage } from '@/src/types/muse';

/**
 * Actionable cards floating directly above the composer instead of living in
 * the message flow. In the transcript they get buried under the keyboard the
 * moment the user starts typing a free-text reply, so the full card renders
 * here — pinned to the input box, it rides the keyboard with the composer.
 * The transcript keeps only a one-line hint plus the collapsed receipt once
 * the card is resolved.
 */

function isPendingAction(message: ChatMessage): boolean {
  if (message.kind === 'choice_card') {
    return !!message.choice && (message.choice.status === 'pending' || message.choice.status === 'submitting');
  }
  if (message.kind === 'input_card') {
    return !!message.input && (message.input.status === 'pending' || message.input.status === 'submitting');
  }
  if (message.kind === 'takeover_card') {
    return !!message.takeover && (message.takeover.status === 'pending' || message.takeover.status === 'submitting');
  }
  if (message.kind === 'permission_card') {
    return !!message.permission && message.permission.status === 'pending';
  }
  return false;
}

export function PendingActionCards({ threadId }: { threadId: string }) {
  const palette = useFlatPalette();
  const messages = useMuseStore((s) => s.messages);
  const pending = messages.filter((m) => m.threadId === threadId && isPendingAction(m));

  if (pending.length === 0) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dock,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          shadowColor: palette.text,
        },
      ]}
    >
      <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
        <View style={styles.stack}>
          {pending.map((message) => {
            if (message.kind === 'choice_card' && message.choice) {
              const choice = message.choice;
              return (
                <ChoiceCard
                  key={message.id}
                  card={choice}
                  onChoose={(option) => resolveChoiceCard(message.id, choice, [option])}
                  onFreeText={() => focusComposerForChoice(message.id, choice)}
                />
              );
            }
            if (message.kind === 'input_card' && message.input) {
              const input = message.input;
              return (
                <InputCard
                  key={message.id}
                  card={input}
                  onSubmit={(values, summary) =>
                    void submitInputCard({ messageId: message.id, card: input, values, summary })
                  }
                  onSkip={() => skipInputCard(message.id, input)}
                />
              );
            }
            if (message.kind === 'takeover_card' && message.takeover) {
              const takeover = message.takeover;
              return (
                <TakeoverCard
                  key={message.id}
                  card={takeover}
                  onResumed={() => void resolveTakeoverCard({ messageId: message.id, card: takeover, resumed: true })}
                  onCancelled={() => void resolveTakeoverCard({ messageId: message.id, card: takeover, resumed: false })}
                />
              );
            }
            if (message.kind === 'permission_card' && message.permission) {
              return <PermissionCard key={message.id} messageId={message.id} payload={message.permission} />;
            }
            return null;
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    marginHorizontal: 12,
    marginBottom: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.card,
    padding: 10,
    elevation: 8,
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
  },
  stack: { gap: 10 },
});
