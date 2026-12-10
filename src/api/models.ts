import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import type {
  CloudModelEntry,
  ModelPreference,
  ModelProviderEntry,
  ModelTierTag,
  ThinkingLevel,
} from '@/src/types/muse';

export type CloudModelsResponse = {
  models: CloudModelEntry[];
  preference: ModelPreference;
  defaults?: {
    defaultModel: string;
    fastModel: string;
    heavyModel: string;
    visionModel: string;
  };
};

export async function fetchModelProviders(): Promise<ModelProviderEntry[]> {
  const response = await apiFetch<{ providers: ModelProviderEntry[] }>('/v1/models/providers');
  return response.providers;
}

export async function configureModelProvider(
  providerId: string,
  input: { apiKey?: string; modelId?: string },
): Promise<ModelProviderEntry> {
  const response = await apiFetch<{ provider: ModelProviderEntry }>(
    `/v1/models/providers/${encodeURIComponent(providerId)}`,
    { method: 'POST', body: input, timeoutMs: 70_000 },
  );
  return response.provider;
}

export async function validateCloudModel(modelId: string): Promise<void> {
  await apiFetch('/v1/models/validate', { method: 'POST', body: { modelId }, timeoutMs: 40_000 });
}

export const THINKING_LABELS: Record<ThinkingLevel, string> = {
  off: '关闭',
  low: '低',
  medium: '中',
  high: '高',
};

export const THINKING_HINTS: Record<ThinkingLevel, string> = {
  off: '跳过推理直出答案，首字最快、消耗最少',
  low: '轻量校验，适合日常问答、日程与手机控机',
  medium: '速度与推理深度的日常均衡档（推荐）',
  high: '深度拆解复杂规划与疑难问题，响应约慢 3–8 秒',
};

export const TIER_LABELS: Record<ModelTierTag, string> = {
  fast: '极速',
  standard: '均衡',
  heavy: '旗舰',
  vision: '视觉',
};

export function resolveEffectiveModelPreference(
  state: {
    cloudModels: CloudModelEntry[];
    modelPreference: ModelPreference;
    threadModelOverrides: Record<string, ModelPreference>;
  },
  threadId = 'main',
): {
  preference: ModelPreference;
  isThreadOverride: boolean;
  activeModelEntry?: CloudModelEntry;
  chipLabel: string;
  supportsThinking: boolean;
} {
  const override = state.threadModelOverrides[threadId];
  const preference = override ?? state.modelPreference;
  const activeModelEntry =
    preference.mode === 'manual' && preference.modelId
      ? state.cloudModels.find((m) => m.id === preference.modelId)
      : undefined;
  const supportsThinking =
    preference.mode === 'auto' ? true : (activeModelEntry?.supportsThinking ?? true);

  const baseName =
    preference.mode === 'auto'
      ? 'Auto'
      : activeModelEntry?.label ??
        (preference.modelId?.split('/').pop() || '模型');
  const shortBase = baseName.length > 12 ? `${baseName.slice(0, 11)}…` : baseName;
  const thinkingBadge =
    supportsThinking && preference.thinkingLevel !== 'medium'
      ? ` · ${THINKING_LABELS[preference.thinkingLevel]}`
      : '';

  return {
    preference,
    isThreadOverride: Boolean(override),
    activeModelEntry,
    chipLabel: `${shortBase}${thinkingBadge}`,
    supportsThinking,
  };
}

export async function fetchCloudModels(): Promise<CloudModelsResponse> {
  const data = await apiFetch<CloudModelsResponse>('/v1/models');
  if (Array.isArray(data.models) && data.preference) {
    useMuseStore.getState().setCloudModelsState(data.models, data.preference);
  }
  return data;
}

export async function updateCloudModelPreference(
  patch: Partial<ModelPreference>,
): Promise<CloudModelsResponse> {
  const data = await apiFetch<CloudModelsResponse>('/v1/models/preference', {
    method: 'PATCH',
    body: patch,
    timeoutMs: 40_000,
  });
  if (Array.isArray(data.models) && data.preference) {
    useMuseStore.getState().setCloudModelsState(data.models, data.preference);
  }
  return data;
}

export async function saveCloudModel(input: {
  id: string;
  label?: string;
  description?: string;
  tier?: ModelTierTag;
  supportsThinking?: boolean;
  supportsVision?: boolean;
  costHint?: string;
  previousId?: string;
}): Promise<CloudModelsResponse> {
  const data = await apiFetch<CloudModelsResponse>('/v1/models', {
    method: 'POST',
    body: input,
  });
  if (Array.isArray(data.models) && data.preference) {
    useMuseStore.getState().setCloudModelsState(data.models, data.preference);
  }
  return data;
}

export async function deleteCloudModel(id: string): Promise<CloudModelsResponse> {
  const data = await apiFetch<CloudModelsResponse>('/v1/models/delete', {
    method: 'POST',
    body: { id },
  });
  if (Array.isArray(data.models) && data.preference) {
    useMuseStore.getState().setCloudModelsState(data.models, data.preference);
  }
  return data;
}
