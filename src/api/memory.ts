import { apiFetch } from '@/src/api/http';
import type { ProfileResponse } from '@/src/services/memoryPresentation';

export type MemoryCategory = 'identity' | 'preference' | 'relationship' | 'habit' | 'project' | 'important_date' | 'other';

export type ImportantDate = {
  title: string;
  person: string;
  date: string;
  calendar: 'gregorian' | 'lunar' | 'unknown';
  repeat: 'yearly' | 'once';
  timeZone: string;
  remind: boolean;
};

export type MemoryFact = {
  id: string;
  category: string;
  factKey: string;
  label?: string;
  displayContent?: string;
  content: string;
  confidence: number;
  visibility: 'private' | 'shareable';
  sourceRef?: string | null;
  status: string;
  updatedAt: string;
  importantDate?: ImportantDate | null;
  needsConfirmation?: boolean;
};

export type MemoryEpisode = { id: string; summary: string; category: string; importance: number; occurredAt: string };
export type MemoryFile = { name: string; content: string; updatedAt?: string };
export type MemoryFactInput = {
  factKey: string;
  category: MemoryCategory;
  content: string;
  visibility: MemoryFact['visibility'];
  sourceRef?: string;
};

export const memoryApi = {
  profile: () => apiFetch<ProfileResponse>('/v1/memory/profile'),
  facts: async () => {
    const result = await apiFetch<{ items: MemoryFact[] }>('/v1/memory/facts');
    return (result.items ?? []).filter((fact) => fact.content.trim() && fact.status !== 'deleted' && fact.status !== 'superseded');
  },
  episodes: async () => {
    const result = await apiFetch<{ items: MemoryEpisode[] }>('/v1/memory/episodes?days=30&limit=20');
    return result.items ?? [];
  },
  files: async () => {
    const result = await apiFetch<{ files: MemoryFile[] }>('/v1/memory/files');
    return result.files ?? [];
  },
  addFact: (input: MemoryFactInput) => apiFetch<{ ok: boolean; items: MemoryFact[] }>('/v1/memory/facts', { method: 'POST', body: input }),
  updateFact: (id: string, input: Partial<Pick<MemoryFactInput, 'content' | 'category' | 'visibility'>>) =>
    apiFetch<MemoryFact>(`/v1/memory/facts/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  deleteFact: (id: string) => apiFetch<void>(`/v1/memory/facts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateProfile: (key: string, value: string) => apiFetch(`/v1/memory/profile/${encodeURIComponent(key)}`, { method: 'PATCH', body: { value } }),
  deleteProfile: (key: string) => apiFetch<void>(`/v1/memory/profile/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  deleteEpisode: (id: string) => apiFetch<void>(`/v1/memory/episodes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveFile: (name: string, content: string) => apiFetch(`/v1/memory/files/${encodeURIComponent(name)}`, { method: 'PUT', body: { content } }),
  reset: () => apiFetch('/v1/memory/reset', { method: 'POST' }),
};
