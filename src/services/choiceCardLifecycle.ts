import type { ChatMessage } from '@/src/types/muse';

/**
 * Positional lifecycle rules for interaction cards.
 *
 * Kept free of store/zustand imports on purpose: this logic runs during
 * hydration (before the store exists) and must be testable without a React
 * runtime.
 */

/**
 * Collapses cards whose moment has passed.
 *
 * The answer to a choice is only stored locally — the reply rides a normal chat
 * turn — so a cold start rehydrates a card that still says `pending` even though
 * the conversation moved on three messages ago. Tapping it then would answer a
 * question nobody is waiting for.
 *
 * The rule is positional, not time-based: if anything in the same thread was
 * created after the card, the card was overtaken. That also covers cards skipped
 * while the app was closed, when no process was around to mark them.
 */
export function collapseOvertakenChoiceCards(messages: ChatMessage[]): ChatMessage[] {
  const latestByThread = new Map<string, number>();
  for (const message of messages) {
    const at = new Date(message.createdAt).getTime();
    const current = latestByThread.get(message.threadId) ?? 0;
    if (at > current) latestByThread.set(message.threadId, at);
  }

  let changed = false;
  const next = messages.map((message) => {
    if (!message.choice || message.choice.status !== 'pending') return message;
    const at = new Date(message.createdAt).getTime();
    const latest = latestByThread.get(message.threadId) ?? at;
    if (latest <= at) return message;
    changed = true;
    return { ...message, choice: { ...message.choice, status: 'superseded' as const } };
  });

  return changed ? next : messages;
}
