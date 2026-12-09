import { useMuseStore } from '@/src/store/useMuseStore';
import type { ChoiceCardOption, ChoiceCardPayload } from '@/src/types/muse';
export { collapseOvertakenChoiceCards } from '@/src/services/choiceCardLifecycle';

/**
 * Lifecycle handling for zero-risk interaction cards.
 *
 * ## Why the answer goes through the normal chat channel
 *
 * Spec 5.3 allows either a dedicated `POST /v1/interactions/:id/respond` or
 * reusing the chat turn. This uses the chat turn: the server's prompt extraction
 * already reads the newest user text, so an answer composed here reaches the
 * model with no new endpoint, no new auth path, and no second source of truth
 * for "what did the user pick".
 *
 * `requestSend` is the existing bridge for "send this as if the user typed it",
 * which is exactly the semantics a card tap has.
 */

function patchCard(messageId: string, patch: Partial<ChoiceCardPayload>): void {
  useMuseStore.setState((state) => ({
    messages: state.messages.map((message) =>
      message.id === messageId && message.choice
        ? { ...message, choice: { ...message.choice, ...patch } }
        : message,
    ),
  }));
}

/** One-line receipt shown after the card collapses (spec 铁律 1). */
function summaryFor(option: ChoiceCardOption): string {
  return option.description ? `${option.label}（${option.description}）` : option.label;
}

/**
 * Applies a selection: collapse the card, then send the answer.
 *
 * Collapsing first matters — the tap must feel instant, and the network round
 * trip for the reply can take seconds.
 */
export function resolveChoiceCard(
  messageId: string,
  card: ChoiceCardPayload,
  picked: ChoiceCardOption[],
): void {
  const summary = picked.map(summaryFor).join('、');
  patchCard(messageId, {
    status: 'resolved',
    resolvedSummary: `已选择 · ${summary}`,
  });

  useMuseStore.getState().requestSend({
    threadId: card.threadId,
    text: `我选择了「${summary}」`,
  });
}

/**
 * Marks still-pending cards as skipped.
 *
 * Called when the user types instead of tapping. Without this the card stays
 * live forever: tapping a stale option days later would answer a question the
 * conversation already moved past.
 *
 * Approval cards are deliberately excluded — a high-risk approval must never be
 * bypassed by chatting about something else (spec 铁律 2).
 */
export function supersedePendingChoiceCards(threadId: string): void {
  let changed = false;
  useMuseStore.setState((state) => ({
    messages: state.messages.map((message) => {
      if (message.threadId !== threadId) return message;
      if (!message.choice || message.choice.status !== 'pending') return message;
      changed = true;
      return { ...message, choice: { ...message.choice, status: 'superseded' } };
    }),
  }));
  if (changed) console.log('[choiceCard] pending cards marked superseded');
}

/**
 * The "都不是 / 直接输入" escape hatch.
 *
 * The card collapses (its question is no longer live) and the composer is asked
 * to take focus through the store counter, because the transcript cannot reach
 * the input ref directly.
 */
export function focusComposerForChoice(messageId: string, card: ChoiceCardPayload): void {
  patchCard(messageId, { status: 'superseded' });
  useMuseStore.getState().requestComposerFocus();
}

