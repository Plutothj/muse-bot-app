import { upsertLocalMemory, weaveNewIdea } from '@/src/ai/local/localMemoryIndex';
import { showToast } from '@/src/services/toast';
import type { IdeaCard } from '@/src/types/muse';

/**
 * Indexes a freshly captured idea and weaves it against existing ideas/goals
 * (v2 spec 5.2).
 *
 * Fire-and-forget: capture must stay instant, so the BGE embedding and the P2
 * weave run behind the UI. Only a merge suggestion is surfaced — that is the
 * one result the user has to act on; the extracted next action is returned by
 * the engine for future UI but not toasted on every capture.
 */
export function indexCapturedIdea(
  idea: Pick<IdeaCard, 'id' | 'title' | 'description'>,
): void {
  void (async () => {
    try {
      await upsertLocalMemory({
        id: idea.id,
        kind: 'idea',
        title: idea.title,
        content: idea.description || idea.title,
      });
      const weave = await weaveNewIdea(`${idea.title}\n${idea.description}`.trim());
      if (weave.mergeSuggestion) showToast(weave.mergeSuggestion, 'info');
    } catch {
      // Local indexing is best-effort; the idea itself is already saved.
    }
  })();
}
