import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type {
  ChoiceCardOption,
  ChoiceCardPayload,
  InputCardPayload,
  TakeoverCardPayload,
} from '@/src/types/muse';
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



// ---------------------------------------------------------------------------
// Input forms and takeover prompts
// ---------------------------------------------------------------------------

/** Posts the answer so a workflow-bound step can resume; best-effort. */
async function reportInteraction(
  interactionId: string,
  value: unknown,
  displayLabel: string,
): Promise<'workflow' | 'chat' | 'none'> {
  try {
    const result = await apiFetch<{ resumedVia?: string; forwarded?: string }>(
      `/v1/interactions/${encodeURIComponent(interactionId)}/respond`,
      { method: 'POST', body: { value, displayLabel }, timeoutMs: 8000 },
    );
    if (result?.resumedVia === 'workflow') return 'workflow';
    return result?.forwarded === 'chat' ? 'chat' : 'none';
  } catch (error) {
    console.warn('[interaction] respond failed', error);
    return 'none';
  }
}

function patchMessage(messageId: string, patch: Record<string, unknown>): void {
  useMuseStore.setState((state) => ({
    messages: state.messages.map((message) =>
      message.id === messageId ? { ...message, ...patch } : message,
    ),
  }));
}

/**
 * Submits a form card.
 *
 * A workflow-bound card only collapses locally: the step it wakes will report
 * its own result, and injecting a chat turn as well would tell the model twice.
 */
export async function submitInputCard(input: {
  messageId: string;
  card: InputCardPayload;
  values: Record<string, unknown>;
  summary: string;
}): Promise<void> {
  patchMessage(input.messageId, {
    input: {
      ...input.card,
      status: 'submitting',
    },
  });

  const via = await reportInteraction(input.card.interactionId, input.values, input.summary);

  patchMessage(input.messageId, {
    input: {
      ...input.card,
      status: 'resolved',
      resolvedSummary: `已提交 · ${input.summary || input.card.title}`,
    },
  });

  if (via === 'chat') {
    useMuseStore.getState().requestSend({
      threadId: input.card.threadId,
      text: `表单已填写：${input.summary}`,
    });
  }
}

/** Skips a form card without answering it. */
export function skipInputCard(messageId: string, card: InputCardPayload): void {
  patchMessage(messageId, {
    input: { ...card, status: 'superseded', resolvedSummary: `已跳过 · ${card.title}` },
  });
  void reportInteraction(card.interactionId, null, '已跳过');
}

/**
 * Resolves a takeover prompt.
 *
 * `resumed` is the "我已处理，继续" path; the workflow that stopped resumes, and
 * a chat-bound one simply gets a turn telling the model to carry on.
 */
export async function resolveTakeoverCard(input: {
  messageId: string;
  card: TakeoverCardPayload;
  resumed: boolean;
}): Promise<void> {
  const { messageId, card, resumed } = input;
  patchMessage(messageId, {
    takeover: { ...card, status: resumed ? 'resolved' : 'rejected' },
  });

  const via = await reportInteraction(
    card.interactionId,
    { resumed },
    resumed ? '已接管并继续' : '已取消任务',
  );

  if (!resumed) return;
  if (via === 'chat') {
    useMuseStore.getState().requestSend({
      threadId: card.threadId,
      text: '我已经在手机上处理好这一步了，请继续刚才的任务。',
    });
  }
}
