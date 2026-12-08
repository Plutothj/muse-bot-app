import { createMMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import {
  mockActivities,
  mockArtifacts,
  mockFeed,
  mockGoals,
  mockIdeas,
  mockMessages,
  mockPermissions,
  mockStatus,
} from './mockData';
import type {
  ActivityEntry,
  AgentStatus,
  ArtifactRef,
  ChatMessage,
  FeedEdition,
  GoalItem,
  IdeaCard,
  PermissionGrant,
} from '@/src/types/muse';

const mmkv = createMMKV();

const storage = createJSONStorage(() => ({
  getItem: (name: string) => mmkv.getString(name) ?? null,
  setItem: (name: string, value: string) => mmkv.set(name, value),
  removeItem: (name: string) => mmkv.remove(name),
}));

type MuseState = {
  status: AgentStatus;
  messages: ChatMessage[];
  ideas: IdeaCard[];
  goals: GoalItem[];
  feed: FeedEdition[];
  artifacts: ArtifactRef[];
  activities: ActivityEntry[];
  permissions: PermissionGrant[];
  activeThreadId: string;
  setActiveThread: (threadId: string) => void;
  addMessage: (message: ChatMessage) => void;
  dismissIdea: (id: string) => void;
  addIdea: (idea: IdeaCard) => void;
  toggleGoalStep: (goalId: string, stepId: string) => void;
  setApprovalStatus: (approvalId: string, status: 'approved' | 'rejected') => void;
  revokePermission: (id: string) => void;
};

export const useMuseStore = create<MuseState>()(
  persist(
    (set) => ({
      status: mockStatus,
      messages: mockMessages,
      ideas: mockIdeas,
      goals: mockGoals,
      feed: mockFeed,
      artifacts: mockArtifacts,
      activities: mockActivities,
      permissions: mockPermissions,
      activeThreadId: 'main',
      setActiveThread: (activeThreadId) => set({ activeThreadId }),
      addMessage: (message) => set((state) => ({ messages: [...state.messages, message] })),
      dismissIdea: (id) => set((state) => ({ ideas: state.ideas.filter((idea) => idea.id !== id) })),
      addIdea: (idea) => set((state) => ({ ideas: [idea, ...state.ideas] })),
      toggleGoalStep: (goalId, stepId) =>
        set((state) => ({
          goals: state.goals.map((goal) =>
            goal.id === goalId
              ? {
                  ...goal,
                  steps: goal.steps.map((step) =>
                    step.id === stepId ? { ...step, done: !step.done } : step,
                  ),
                }
              : goal,
          ),
        })),
      setApprovalStatus: (approvalId, approvalStatus) =>
        set((state) => ({
          messages: state.messages.map((message) =>
            message.approval?.approvalId === approvalId
              ? {
                  ...message,
                  approval: { ...message.approval, status: approvalStatus },
                }
              : message,
          ),
          status:
            approvalStatus === 'approved'
              ? { ...state.status, state: 'working', pendingApprovalCount: 0 }
              : { ...state.status, state: 'idle', pendingApprovalCount: 0 },
        })),
      revokePermission: (id) =>
        set((state) => ({ permissions: state.permissions.filter((item) => item.id !== id) })),
    }),
    {
      name: 'muse-store-v2',
      storage,
    },
  ),
);
