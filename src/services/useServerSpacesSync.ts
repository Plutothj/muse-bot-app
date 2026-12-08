import { useEffect } from 'react';

import {
  useFeedQuery,
  useGoalsQuery,
  useIdeasQuery,
  useLibraryQuery,
  useThreadsQuery,
  useWorkflowsQuery,
} from '@/src/api/queries';
import { useMuseStore, type SideChat } from '@/src/store/useMuseStore';

/**
 * Hydrates the drawer spaces from the backend.
 *
 * The store starts empty — there is no seeded demo data any more, so a
 * response that never arrives leaves an honest empty state instead of a
 * transcript mixed with fake rows. Each effect only writes when the server
 * actually returned something, so a failed request leaves the previous data
 * (or emptiness) alone rather than blanking a populated screen.
 *
 * Pass `enabled: false` before onboarding finishes: firing a dozen requests on
 * the welcome screen surfaced transport errors on top of content the user
 * hasn't opted into yet.
 */
export function useServerSpacesSync(enabled = true): void {
  const ideas = useIdeasQuery(enabled);
  const goals = useGoalsQuery(enabled);
  const feed = useFeedQuery(enabled);
  const library = useLibraryQuery(enabled);
  const workflows = useWorkflowsQuery(enabled);
  const threads = useThreadsQuery(enabled);

  useEffect(() => {
    if (ideas.data) useMuseStore.setState({ ideas: ideas.data });
  }, [ideas.data]);

  useEffect(() => {
    if (goals.data) useMuseStore.setState({ goals: goals.data });
  }, [goals.data]);

  useEffect(() => {
    if (feed.data) useMuseStore.setState({ feed: feed.data });
  }, [feed.data]);

  useEffect(() => {
    if (library.data) useMuseStore.setState({ artifacts: library.data });
  }, [library.data]);

  useEffect(() => {
    if (workflows.data) useMuseStore.setState({ workflows: workflows.data });
  }, [workflows.data]);

  useEffect(() => {
    if (!threads.data) return;
    // The main thread is pinned by the UI, so only secondary threads are
    // mirrored into the drawer list.
    const mapped: SideChat[] = threads.data
      .filter((thread) => !thread.isMain)
      .map((thread) => ({
        id: thread.id,
        title: thread.title,
        state: thread.status === 'running' ? 'running' : thread.status === 'waiting' ? 'waiting' : 'idle',
        createdAt: thread.updatedAt,
      }));
    useMuseStore.getState().setSideChats(mapped);
  }, [threads.data]);
}
