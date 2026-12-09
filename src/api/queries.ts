import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { apiFetch, isAuthError } from '@/src/api/http';
import type {
  AgentStatus,
  ArtifactRef,
  FeedEdition,
  GoalItem,
  IdeaCard,
  WorkflowRecord,
} from '@/src/types/muse';
import type { LiveContextSnapshot, ProactivityLevel } from '@/src/types/context';

export const queryKeys = {
  agentStatus: ['agentStatus'] as const,
  goals: ['goals'] as const,
  ideas: ['ideas'] as const,
  feed: ['feed'] as const,
  library: ['library'] as const,
  devices: ['devices'] as const,
  snapshot: ['contextSnapshot'] as const,
  proactivity: ['proactivity'] as const,
  threads: ['threads'] as const,
  workflows: ['workflows'] as const,
  activeRuns: ['active-runs'] as const,
  auditLog: ['audit-log'] as const,
  messages: (threadId: string) => ['messages', threadId] as const,
};

/** A workflow can update every output surface, not just its own list row. */
export async function refreshWorkflowSurfaces(client: QueryClient): Promise<void> {
  await Promise.all([
    queryKeys.workflows, queryKeys.feed, queryKeys.library,
    queryKeys.activeRuns, queryKeys.auditLog, queryKeys.agentStatus,
  ].map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** Server threads (side chats) used by the drawer list. */
export function useThreadsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.threads,
    queryFn: async () => {
      const payload = await apiFetch<{ threads?: Array<{ id: string; title: string; isMain: boolean; status: string; updatedAt: string }> }>(
        '/v1/threads',
      );
      return payload.threads ?? [];
    },
    enabled,
    staleTime: 15_000,
  });
}

/** Persisted messages for resume after the app was backgrounded. */
export function useMessagesQuery(threadId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.messages(threadId),
    queryFn: async () => {
      const payload = await apiFetch<{ messages?: Array<{ id: string; role: string; parts: unknown[]; createdAt: string }> }>(
        `/v1/messages?threadId=${encodeURIComponent(threadId)}&limit=30`,
      );
      return payload.messages ?? [];
    },
    enabled,
    staleTime: 5_000,
  });
}

export function useWorkflowsQuery(enabled = true, polling = false) {
  return useQuery({
    queryKey: queryKeys.workflows,
    enabled,
    queryFn: async () => {
      const payload = await apiFetch<{ items?: WorkflowRecord[] }>('/v1/workflows');
      return payload.items ?? [];
    },
    retry: 1,
    staleTime: 10_000,
    refetchInterval: (query) => {
      if (isAuthError(query.state.error)) return false;
      return polling || query.state.data?.some(
        (workflow) => workflow.lastRunStatus === 'running',
      ) ? 4000 : false;
    },
  });
}

/** Server payloads are optional today; hooks fall back to local mock data. */
type ListResponse<T> = { items?: T[]; data?: T[] } | T[];

function unwrap<T>(payload: ListResponse<T>): T[] {
  if (Array.isArray(payload)) return payload;
  return payload?.items ?? payload?.data ?? [];
}

export function useAgentStatusQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentStatus,
    queryFn: () => apiFetch<AgentStatus & { updatedAt?: string }>('/v1/agent/status'),
    enabled,
    refetchInterval: 5000,
    staleTime: 3000,
  });
}

export function useGoalsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.goals,
    enabled,
    queryFn: async () => unwrap(await apiFetch<ListResponse<GoalItem>>('/v1/goals')),
    retry: 1,
  });
}

export function useIdeasQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.ideas,
    enabled,
    queryFn: async () => unwrap(await apiFetch<ListResponse<IdeaCard>>('/v1/ideas')),
    retry: 1,
  });
}

export function useFeedQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.feed,
    enabled,
    queryFn: async () => unwrap(await apiFetch<ListResponse<FeedEdition>>('/v1/feed')),
    retry: 1,
  });
}

export function useLibraryQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.library,
    enabled,
    queryFn: async () => unwrap(await apiFetch<ListResponse<ArtifactRef>>('/v1/library')),
    retry: 1,
  });
}

export function useContextSnapshotQuery() {
  return useQuery({
    queryKey: queryKeys.snapshot,
    queryFn: () => apiFetch<LiveContextSnapshot>('/v1/context/snapshot'),
    refetchInterval: 30_000,
  });
}

export function useRegisterDeviceMutation() {
  return useMutation({
    mutationFn: (input: { token: string; platform: string }) =>
      apiFetch<{ ok: boolean }>('/devices', { method: 'POST', body: input }),
  });
}

export function useSetProactivityMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (level: ProactivityLevel) =>
      apiFetch<{ ok: boolean }>('/v1/proactivity', { method: 'POST', body: { level } }),
    // Optimistic write so the toggle feels instant even before the server replies.
    onMutate: async (level) => {
      await client.cancelQueries({ queryKey: queryKeys.proactivity });
      const previous = client.getQueryData<ProactivityLevel>(queryKeys.proactivity);
      client.setQueryData(queryKeys.proactivity, level);
      return { previous };
    },
    onError: (_error, _level, context) => {
      if (context?.previous) client.setQueryData(queryKeys.proactivity, context.previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.proactivity }),
  });
}

export function useUpdateAgentStatusMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<AgentStatus>) =>
      apiFetch<AgentStatus>('/v1/agent/status', { method: 'POST', body: patch }),
    onSuccess: (data) => client.setQueryData(queryKeys.agentStatus, data),
  });
}
