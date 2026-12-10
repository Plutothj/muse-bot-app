import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';

import {
  useFeedQuery,
  useGoalsQuery,
  useIdeasQuery,
  useLibraryQuery,
  useThreadsQuery,
  useWorkflowsQuery,
  queryKeys,
  refreshWorkflowSurfaces,
} from '@/src/api/queries';
import { readSpace, writeSpace } from '@/src/db/spaceCache';
import { useMuseStore, type SideChat } from '@/src/store/useMuseStore';
import { subscribeSpaceRefresh } from '@/src/services/spaceRefresh';
import {
  checkWorkflowRuns,
  settleWorkflowRunChecks,
  useWorkflowRunsStore,
  WORKFLOW_RUN_POLL_MS,
} from '@/src/services/workflowRuns';
import { showToast } from '@/src/services/toast';
import { fetchCloudModels } from '@/src/api/models';

/**
 * Hydrates the drawer spaces from the backend, with a local cache in front.
 *
 * Render order matters on a cold start:
 *   1. the SQLite snapshot paints immediately, so tabs are never blank;
 *   2. the live query overwrites it and writes through to the cache.
 *
 * Each live effect only writes when the server actually returned something, so a
 * failed request leaves the previous data (or emptiness) alone rather than
 * blanking a populated screen.
 *
 * Pass `enabled: false` before onboarding finishes: firing a dozen requests on
 * the welcome screen surfaced transport errors on top of content the user
 * hasn't opted into yet.
 */
export function useServerSpacesSync(enabled = true): void {
  const client = useQueryClient();
  const ideas = useIdeasQuery(enabled);
  const goals = useGoalsQuery(enabled);
  const feed = useFeedQuery(enabled);
  const library = useLibraryQuery(enabled);
  const workflows = useWorkflowsQuery(enabled);
  const threads = useThreadsQuery(enabled);
  const pending = useWorkflowRunsStore((state) => state.pending);
  const trackedRuns = useMemo(() => Object.values(pending), [pending]);
  const runChecks = useQuery({
    queryKey: ['workflow-run-monitor', ...trackedRuns.map((run) => run.runId).sort()],
    queryFn: ({ signal }) => checkWorkflowRuns(trackedRuns, signal),
    enabled: enabled && trackedRuns.length > 0,
    refetchInterval: WORKFLOW_RUN_POLL_MS,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  useEffect(() => {
    if (!runChecks.data) return;
    const result = settleWorkflowRunChecks(runChecks.data);
    for (const notice of result.notices) showToast(notice, 'info');
    if (result.refresh) void refreshWorkflowSurfaces(client);
  }, [client, runChecks.data]);

  useEffect(() => {
    if (!enabled) return;
    void fetchCloudModels().catch(() => undefined);
    return subscribeSpaceRefresh(() => { void refreshWorkflowSurfaces(client); });
  }, [client, enabled]);

  // Polling is also a recovery path when a completion socket frame was missed.
  const previousRuns = useRef<string | null>(null);
  useEffect(() => {
    if (!workflows.data) return;
    const signature = JSON.stringify(workflows.data.map((workflow) => [
      workflow.id, workflow.lastRunAt, workflow.lastRunStatus,
    ]));
    const changed = previousRuns.current !== null && previousRuns.current !== signature;
    previousRuns.current = signature;
    if (!changed) return;
    void Promise.all([queryKeys.feed, queryKeys.library, queryKeys.activeRuns, queryKeys.auditLog]
      .map((queryKey) => client.invalidateQueries({ queryKey })));
  }, [client, workflows.data]);

  // 1. Cache pass: last known contents, rendered before any network answer.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const [cachedIdeas, cachedGoals, cachedFeed, cachedArtifacts, cachedWorkflows] =
        await Promise.all([
          readSpace('ideas'),
          readSpace('goals'),
          readSpace('feed'),
          readSpace('artifacts'),
          readSpace('workflows'),
        ]);
      if (cancelled) return;

      const patch: Record<string, unknown> = {};
      // SQLite can resolve after the network or a live event. Never let an old
      // snapshot erase newly received rows (including an authoritative []).
      const store = useMuseStore.getState();
      if (cachedIdeas && !store.ideas.length && client.getQueryData(queryKeys.ideas) === undefined) patch.ideas = cachedIdeas;
      if (cachedGoals && !store.goals.length && client.getQueryData(queryKeys.goals) === undefined) patch.goals = cachedGoals;
      if (cachedFeed && !store.feed.length && client.getQueryData(queryKeys.feed) === undefined) patch.feed = cachedFeed;
      if (cachedArtifacts && !store.artifacts.length && client.getQueryData(queryKeys.library) === undefined) patch.artifacts = cachedArtifacts;
      if (cachedWorkflows && !store.workflows.length && client.getQueryData(queryKeys.workflows) === undefined) patch.workflows = cachedWorkflows;

      if (Object.keys(patch).length > 0) useMuseStore.setState(patch as never);
    })().catch((error) => console.warn('[spaces] cache read failed', error));

    return () => {
      cancelled = true;
    };
  }, [client]);

  // 2. Live pass: server truth wins, then flows back into the cache.
  useEffect(() => {
    if (!ideas.data) return;
    const store = useMuseStore.getState();
    if (!store.seenInitialized.ideas) {
      store.markSpaceSeen('ideas', ideas.data.map((item) => item.id));
    }
    useMuseStore.setState({ ideas: ideas.data });
    void writeSpace('ideas', ideas.data).catch(() => undefined);
  }, [ideas.data]);

  useEffect(() => {
    if (!goals.data) return;
    const store = useMuseStore.getState();
    if (!store.seenInitialized.goals) {
      store.markSpaceSeen('goals', goals.data.map((item) => item.id));
    }
    useMuseStore.setState({ goals: goals.data });
    void writeSpace('goals', goals.data).catch(() => undefined);
  }, [goals.data]);

  useEffect(() => {
    if (!feed.data) return;
    const serverFeed = feed.data;
    const mergedFeed = [
      ...useMuseStore.getState().feed.filter((item) => item.id.startsWith('proactive-') && !serverFeed.some((remote) => remote.id === item.id)),
      ...serverFeed,
    ];
    useMuseStore.setState({ feed: mergedFeed });
    void writeSpace('feed', mergedFeed).catch(() => undefined);
  }, [feed.data]);

  useEffect(() => {
    if (!library.data) return;
    const store = useMuseStore.getState();
    if (!store.seenInitialized.library) {
      store.markSpaceSeen('library', library.data.map((item) => item.id));
    }
    useMuseStore.setState({ artifacts: library.data });
    void writeSpace('artifacts', library.data).catch(() => undefined);
  }, [library.data]);

  useEffect(() => {
    if (!workflows.data || workflows.isFetching || workflows.isError) return;
    const store = useMuseStore.getState();
    if (!store.seenInitialized.workflows) {
      store.markSpaceSeen('workflows', workflows.data.map((item) => item.id));
    }
    useMuseStore.setState({ workflows: workflows.data });
    void writeSpace('workflows', workflows.data).catch(() => undefined);
  }, [workflows.data, workflows.isFetching, workflows.isError]);

  useEffect(() => {
    if (!threads.data) return;
    // The main thread is pinned by the UI, so only secondary threads are
    // mirrored into the drawer list.
    const mapped: SideChat[] = threads.data
      .filter((thread) => !thread.isMain)
      .map((thread) => ({
        id: thread.id,
        title: thread.title,
        state:
          thread.status === 'running'
            ? 'running'
            : thread.status === 'waiting'
              ? 'waiting'
              : 'idle',
        createdAt: thread.updatedAt,
      }));
    useMuseStore.getState().setSideChats(mapped);
    void writeSpace('threads', threads.data).catch(() => undefined);
  }, [threads.data]);
}
