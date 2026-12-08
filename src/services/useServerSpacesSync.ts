import { useEffect } from 'react';

import { useFeedQuery, useGoalsQuery, useIdeasQuery, useLibraryQuery, useWorkflowsQuery } from '@/src/api/queries';
import { useMuseStore } from '@/src/store/useMuseStore';

/**
 * Replaces the local mock spaces with server state once the backend answers.
 *
 * The store seeds itself from mock data so the UI is demoable offline; this hook
 * overwrites each space only when a real response arrives, so a failed request
 * never blanks the screen.
 */
export function useServerSpacesSync(): void {
  const ideas = useIdeasQuery();
  const goals = useGoalsQuery();
  const feed = useFeedQuery();
  const library = useLibraryQuery();
  const workflows = useWorkflowsQuery();

  useEffect(() => {
    if (ideas.data?.length) useMuseStore.setState({ ideas: ideas.data });
  }, [ideas.data]);

  useEffect(() => {
    if (goals.data?.length) useMuseStore.setState({ goals: goals.data });
  }, [goals.data]);

  useEffect(() => {
    if (feed.data?.length) useMuseStore.setState({ feed: feed.data });
  }, [feed.data]);

  useEffect(() => {
    if (library.data?.length) useMuseStore.setState({ artifacts: library.data });
  }, [library.data]);

  useEffect(() => {
    if (workflows.data?.length) useMuseStore.setState({ workflows: workflows.data });
  }, [workflows.data]);
}
