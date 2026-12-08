import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createMMKV } from 'react-native-mmkv';

import { setByPointer } from './jsonPointer';
import type { A2UIMessage, A2UISurface } from './types';

type A2UIState = {
  surfaces: Record<string, A2UISurface>;
  applyMessage: (message: A2UIMessage) => void;
  setDataValue: (surfaceId: string, path: string, value: unknown) => void;
  removeSurface: (surfaceId: string) => void;
  reset: () => void;
};

const mmkv = createMMKV({ id: 'muse-a2ui' });

export const useA2UIStore = create<A2UIState>()(
  persist(
    (set) => ({
  surfaces: {},

  applyMessage: (message) =>
    set((state) => {
      if ('createSurface' in message) {
        const { surfaceId, rootComponentId, components = [], dataModel = {} } = message.createSurface;
        const componentsMap = { ...(state.surfaces[surfaceId]?.componentsMap ?? {}) };
        for (const component of components) componentsMap[component.id] = component;
        return {
          surfaces: {
            ...state.surfaces,
            [surfaceId]: { surfaceId, rootId: rootComponentId, componentsMap, dataModel },
          },
        };
      }

      if ('updateComponents' in message) {
        const { surfaceId, components } = message.updateComponents;
        const existing = state.surfaces[surfaceId];
        if (!existing) return state;
        const componentsMap = { ...existing.componentsMap };
        for (const component of components) componentsMap[component.id] = component;
        return {
          surfaces: { ...state.surfaces, [surfaceId]: { ...existing, componentsMap } },
        };
      }

      if ('updateDataModel' in message) {
        const { surfaceId, path, value } = message.updateDataModel;
        const existing = state.surfaces[surfaceId];
        if (!existing) return state;
        return {
          surfaces: {
            ...state.surfaces,
            [surfaceId]: {
              ...existing,
              dataModel: setByPointer(existing.dataModel, path, value) as Record<string, unknown>,
            },
          },
        };
      }

      if ('deleteSurface' in message) {
        const { surfaceId } = message.deleteSurface;
        const next = { ...state.surfaces };
        delete next[surfaceId];
        return { surfaces: next };
      }

      return state;
    }),

  setDataValue: (surfaceId, path, value) =>
    set((state) => {
      const existing = state.surfaces[surfaceId];
      if (!existing) return state;
      return {
        surfaces: {
          ...state.surfaces,
          [surfaceId]: {
            ...existing,
            dataModel: setByPointer(existing.dataModel, path, value) as Record<string, unknown>,
          },
        },
      };
    }),

  removeSurface: (surfaceId) =>
    set((state) => {
      const next = { ...state.surfaces };
      delete next[surfaceId];
      return { surfaces: next };
    }),

  reset: () => set({ surfaces: {} }),
    }),
    {
      name: 'muse-a2ui-v1',
      storage: createJSONStorage(() => ({
        getItem: (name: string) => mmkv.getString(name) ?? null,
        setItem: (name: string, value: string) => mmkv.set(name, value),
        removeItem: (name: string) => mmkv.remove(name),
      })),
      // Surfaces are part of the conversation, so a cold start must be able to
      // render them again instead of falling back to "卡片暂不可用".
      partialize: (state) => ({ surfaces: state.surfaces }),
    },
  ),
);
