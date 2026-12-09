import { useQuery } from '@tanstack/react-query';

import { apiFetch } from '@/src/api/http';

/**
 * The one fact that decides what to call the user.
 *
 * The cloud memory already stores `display_name` (e.g. 田儿（儿化音）); reading it
 * back keeps the drawer, settings and onboarding greeting consistent with how
 * the agent actually addresses the person.
 */
export type MemoryFactLike = {
  id?: string;
  category?: string;
  factKey: string;
  content: string;
};

export function useMemoryFacts() {
  return useQuery({
    queryKey: ['memory-facts'],
    queryFn: async () => {
      const payload = await apiFetch<{ items?: MemoryFactLike[] }>('/v1/memory/facts');
      return payload.items ?? [];
    },
    staleTime: 60_000,
    retry: 1,
  }).data;
}

export function displayNameOf(facts: MemoryFactLike[] | undefined): string | null {
  const fact = facts?.find((item) => item.factKey === 'display_name' || item.factKey === 'name');
  if (!fact?.content) return null;
  // Strip any leading `称呼：` / `怎么称呼你：` prefix and parenthetical pronunciation notes.
  const stripped = fact.content.replace(/^[^：:]{1,12}[：:]\s*/, '').trim();
  const name = stripped.split(/[（(]/)[0].trim();
  return name || null;
}
