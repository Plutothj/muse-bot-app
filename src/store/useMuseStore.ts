import { collapseOvertakenChoiceCards } from '@/src/services/choiceCards';
import { extractEmotionTag } from '@/src/services/agentStatus';
import { recoverMessageAttachments } from '@/src/services/chatAttachments';
import {
  persistMessage,
  persistMessages,
  removePersistedMessage,
} from '@/src/services/messagePersistence';
import { createMMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type {
  ActivityEntry,
  AgentStatus,
  ApprovalPayload,
  ArtifactRef,
  ChatMessage,
  CloudModelEntry,
  FeedEdition,
  GoalItem,
  IdeaCard,
  ModelPreference,
  PermissionCardPayload,
  PermissionGrant,
  WorkflowRecord,
} from '@/src/types/muse';

const mmkv = createMMKV();

const storage = createJSONStorage(() => ({
  getItem: (name: string) => mmkv.getString(name) ?? null,
  setItem: (name: string, value: string) => mmkv.set(name, value),
  removeItem: (name: string) => mmkv.remove(name),
}));

export type SideChat = {
  id: string;
  title: string;
  /** Last message preview for the drawer list. */
  preview?: string;
  state: 'idle' | 'running' | 'waiting';
  createdAt: string;
  /** Pinned threads sort above the rest in the drawer. */
  pinned?: boolean;
};

type MuseState = {
  status: AgentStatus;
  /**
   * Short-lived expression cue that outranks the state mapping: 接收任务 on
   * send, 任务完成/出错 when a turn settles. Without this the orb only ever
   * showed the four state faces and skipped the rest of the emotion table.
   */
  emotionPulse: { id: string; until: number } | null;
  pulseEmotion: (id: string, durationMs?: number) => void;
  /**
   * Tool currently executing, written by `data-tool-progress`. The header maps
   * this to a tool-specific face (search / memory / network / device) instead
   * of showing the generic "working" ball for the whole turn.
   */
  activeTool: string | null;
  setActiveTool: (tool: string | null) => void;
  messages: ChatMessage[];
  ideas: IdeaCard[];
  goals: GoalItem[];
  feed: FeedEdition[];
  artifacts: ArtifactRef[];
  activities: ActivityEntry[];
  permissions: PermissionGrant[];
  sideChats: SideChat[];
  activeThreadId: string;
  workflows: WorkflowRecord[];
  setActiveThread: (threadId: string) => void;
  addMessage: (message: ChatMessage) => void;
  /** Removes one message (long-press → 删除). */
  removeMessage: (id: string) => void;
  /**
   * Merges server history into the local thread without duplicating rows the
   * device already has. Used when a thread is opened and the cloud has more
   * history than MMKV kept.
   */
  mergeMessages: (threadId: string, incoming: ChatMessage[]) => void;
  markFeedRead: (id: string) => void;
  addSideChat: (chat: SideChat) => void;
  /** Replaces the side-chat list with the server's threads. */
  setSideChats: (chats: SideChat[]) => void;
  renameSideChat: (id: string, title: string) => void;
  /** Pins a thread to the top of the drawer. */
  pinSideChat: (id: string, pinned: boolean) => void;
  /**
   * Text another screen asked the chat to send (Idea → 交给我来做, onboarding
   * first task). The chat screen drains it and calls the real send path; writing
   * a local bubble instead, as the old code did, never reached the model.
   */
  pendingSend: { threadId: string; text: string; id: string } | null;
  pendingComposerDraft: {
    id: string;
    threadId: string;
    text: string;
    quote?: {
      messageId: string;
      role: 'user' | 'agent';
      previewText: string;
      kind?: 'message' | 'briefing' | 'document';
      title?: string;
      fullContext?: string;
    };
    mentions?: Array<{ id: string; title: string; kind: 'goal' | 'artifact'; fileUrl?: string }>;
  } | null;
  /**
   * Bumped when a card asks for the keyboard. A counter, not a boolean: two
   * consecutive requests must both focus, and a boolean would be a no-op the
   * second time because the value would not change.
   */
  composerFocusRequest: number;
  requestComposerFocus: () => void;
  requestSend: (input: { threadId: string; text: string }) => void;
  consumePendingSend: () => { threadId: string; text: string; id: string } | null;
  requestComposerDraft: (input: {
    threadId: string;
    text: string;
    quote?: {
      messageId: string;
      role: 'user' | 'agent';
      previewText: string;
      kind?: 'message' | 'briefing' | 'document';
      title?: string;
      fullContext?: string;
    };
    mentions?: Array<{ id: string; title: string; kind: 'goal' | 'artifact'; fileUrl?: string }>;
  }) => void;
  consumePendingComposerDraft: () => MuseState['pendingComposerDraft'];
  seenSpaceIds: {
    goals: string[];
    workflows: string[];
    ideas: string[];
    library: string[];
  };
  seenInitialized: {
    goals: boolean;
    workflows: boolean;
    ideas: boolean;
    library: boolean;
  };
  markSpaceSeen: (space: 'goals' | 'workflows' | 'ideas' | 'library', ids: string[]) => void;
  markAllFeedRead: () => void;
  removeSideChat: (id: string) => void;
  dismissIdea: (id: string) => void;
  addIdea: (idea: IdeaCard) => void;
  toggleGoalStep: (goalId: string, stepId: string) => void;
  addGoal: (goal: GoalItem) => void;
  addArtifact: (artifact: ArtifactRef) => void;
  upsertWorkflow: (workflow: WorkflowRecord) => void;
  setWorkflows: (workflows: WorkflowRecord[]) => void;
  setWorkflowEnabledLocal: (id: string, enabled: boolean) => void;
  setApprovalStatus: (approvalId: string, status: 'approved' | 'rejected') => void;
  /** Applies a decision that another surface (e.g. the cloud) already made. */
  applyRemoteApprovalStatus: (
    approvalId: string,
    status: 'approved' | 'rejected' | 'expired',
  ) => void;
  /** Reverts an optimistic decision if the cloud resolve request failed. */
  revertApprovalPending: (approvalId: string) => void;
  setApprovalScope: (approvalId: string, scope: ApprovalPayload['selectedScope']) => void;
  updatePermissionCard: (messageId: string, patch: Partial<PermissionCardPayload>) => void;
  revokePermission: (id: string) => void;
  cloudModels: CloudModelEntry[];
  modelPreference: ModelPreference;
  threadModelOverrides: Record<string, ModelPreference>;
  setCloudModelsState: (models: CloudModelEntry[], preference: ModelPreference) => void;
  setModelPreference: (patch: Partial<ModelPreference>) => void;
  setThreadModelOverride: (threadId: string, override: ModelPreference | null) => void;
};

/** Idle agent, zero tasks — the shape the server reports on a fresh session. */
const emptyStatus: AgentStatus = {
  state: 'idle',
  statusText: '在线 · 随时待命',
  activeTaskCount: 0,
  pendingApprovalCount: 0,
};

// Populated from GET /v1/threads; no placeholder chats.
const defaultSideChats: SideChat[] = [];

export type ApprovalOutcomeHandler = (
  approvalId: string,
  status: 'approved' | 'rejected',
) => void;

/**
 * Set by the services layer so approving a card can actually run the pending
 * device tool. Kept as a hook rather than an import to avoid a store ⇄
 * dispatcher cycle.
 */
let approvalOutcomeHandler: ApprovalOutcomeHandler | null = null;

export function registerApprovalOutcomeHandler(handler: ApprovalOutcomeHandler): void {
  approvalOutcomeHandler = handler;
}

/** Pending auto-clear for the transient expression cue. */
let emotionPulseTimer: ReturnType<typeof setTimeout> | null = null;

export const useMuseStore = create<MuseState>()(
  persist(
    (set, get) => ({
      // No seed data: every space is filled by the backend. Showing demo rows
      // here made real responses look interleaved with fake ones.
      status: emptyStatus,
      emotionPulse: null,
      pulseEmotion: (id, durationMs = 1800) => {
        if (emotionPulseTimer) clearTimeout(emotionPulseTimer);
        set({ emotionPulse: { id, until: Date.now() + durationMs } });
        // Cleared from the store rather than the view so every consumer sees
        // the same cue window and the timer survives re-renders.
        emotionPulseTimer = setTimeout(() => {
          emotionPulseTimer = null;
          set({ emotionPulse: null });
        }, durationMs);
      },
      activeTool: null,
      setActiveTool: (activeTool) => set({ activeTool }),
      messages: [],
      ideas: [],
      goals: [],
      feed: [],
      artifacts: [],
      activities: [],
      permissions: [],
      sideChats: defaultSideChats,
      activeThreadId: 'main',
      workflows: [],
      setActiveThread: (activeThreadId) => set({ activeThreadId }),
      mergeMessages: (threadId, incoming) => {
        if (incoming.length === 0) return;
        // Deduplicate incoming by id first (keeping the latest occurrence).
        const incomingById = new Map<string, ChatMessage>();
        const existingById = new Map(get().messages.map((message) => [message.id, message]));
        for (const msg of incoming) {
          const existing = existingById.get(msg.id);
          incomingById.set(msg.id, existing?.role === 'user' ? recoverMessageAttachments(existing, msg) : msg);
        }
        const dedupedIncoming = [...incomingById.values()];
        // The backend now uses one id source for both the SSE message and the
        // history row, so a plain id merge is enough. Legacy duplicates are
        // removed by the one-time SQLite migration in `db/messages.ts`.
        persistMessages(dedupedIncoming);
        set((state) => {
          // Self-heal any already-duplicated rows in memory by id.
          const dedupedState: ChatMessage[] = [];
          const seenIds = new Set<string>();
          let attachmentsRecovered = false;
          for (const existing of state.messages) {
            if (seenIds.has(existing.id)) continue;
            seenIds.add(existing.id);
            const recovered = existing.role === 'user' ? incomingById.get(existing.id) ?? existing : existing;
            attachmentsRecovered ||= recovered !== existing;
            dedupedState.push(recovered);
          }

          const known = new Set(dedupedState.map((message) => message.id));
          const additions = dedupedIncoming.filter((message) => {
            if (known.has(message.id)) return false;
            if (message.role === 'agent' && message.kind === 'text') {
              const incomingText = extractEmotionTag(message.content ?? '').cleaned.trim();
              const incomingAt = Date.parse(message.createdAt);
              if (incomingText) {
                const hasMirror = dedupedState.some((existing) => {
                  if (existing.threadId !== message.threadId) return false;
                  if (existing.role !== 'agent' || existing.kind !== 'text') return false;
                  const existingText = extractEmotionTag(existing.content ?? '').cleaned.trim();
                  if (existingText !== incomingText) return false;
                  const existingAt = Date.parse(existing.createdAt);
                  if (Number.isFinite(incomingAt) && Number.isFinite(existingAt)) {
                    return Math.abs(existingAt - incomingAt) < 30_000;
                  }
                  return true;
                });
                if (hasMirror) return false;
              }
            }
            return true;
          });
          if (!attachmentsRecovered && additions.length === 0 && dedupedState.length === state.messages.length) return state;
          // Keep the transcript chronological: server rows may predate local ones.
          const merged = [...dedupedState, ...additions].sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          );
          // Backfill can arrive after a card was answered: collapse anything the
          // newer messages have overtaken so a stale option is not tappable.
          return { messages: collapseOvertakenChoiceCards(merged) };
        });
      },
      addMessage: (message) => {
        let persistedCopy: ChatMessage | null = message;
        set((state) => {
          const existingIndex = state.messages.findIndex((item) => item.id === message.id);
          let nextMessages: ChatMessage[];

          if (existingIndex >= 0) {
            const existing = state.messages[existingIndex];
            const merged: ChatMessage = {
              ...existing,
              ...message,
              createdAt: existing.createdAt || message.createdAt,
            };
            persistedCopy = merged;
            nextMessages = state.messages.map((item, idx) => (idx === existingIndex ? merged : item));
          } else if (message.role === 'agent' && message.kind === 'text') {
            const incomingText = extractEmotionTag(message.content ?? '').cleaned.trim();
            const incomingAt = Date.parse(message.createdAt);
            const mirrorIndex = incomingText
              ? state.messages.findIndex((existing) => {
                  if (existing.threadId !== message.threadId) return false;
                  if (existing.role !== 'agent' || existing.kind !== 'text') return false;
                  const existingText = extractEmotionTag(existing.content ?? '').cleaned.trim();
                  if (existingText !== incomingText) return false;
                  const existingAt = Date.parse(existing.createdAt);
                  if (Number.isFinite(incomingAt) && Number.isFinite(existingAt)) {
                    return Math.abs(existingAt - incomingAt) < 30_000;
                  }
                  return true;
                })
              : -1;

            if (mirrorIndex >= 0) {
              const existing = state.messages[mirrorIndex];
              const incomingIsServerId = message.id.startsWith('msg-');
              const existingIsServerId = existing.id.startsWith('msg-');
              if (incomingIsServerId && !existingIsServerId) {
                const replaced: ChatMessage = {
                  ...existing,
                  ...message,
                  createdAt: existing.createdAt || message.createdAt,
                };
                removePersistedMessage(existing.id);
                persistedCopy = replaced;
                nextMessages = state.messages.map((item, idx) =>
                  idx === mirrorIndex ? replaced : item,
                );
              } else {
                persistedCopy = null;
                return state;
              }
            } else {
              nextMessages = [...state.messages, message];
            }
          } else {
            nextMessages = [...state.messages, message];
          }

          // Sorted insertion, not append: tool-progress rows and cards can
          // arrive after the reply they preceded (the stream flushes late), and
          // appending put "调用手机能力" below the answer it belongs to.
          const messages = [...nextMessages].sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          );
          // Keep side-chat previews in sync so the drawer list stays useful.
          const sideChats =
            message.threadId === 'main'
              ? state.sideChats
              : state.sideChats.map((chat) =>
                  chat.id === message.threadId
                    ? { ...chat, preview: (message.content ?? '').slice(0, 40) || chat.preview }
                    : chat,
                );
          return { messages, sideChats };
        });
        // SQLite is the durable copy; the array stays for rendering.
        if (persistedCopy) persistMessage(persistedCopy);
      },
      removeMessage: (id) => {
        removePersistedMessage(id);
        set((state) => ({ messages: state.messages.filter((message) => message.id !== id) }));
      },
      markFeedRead: (id) =>
        set((state) => ({
          feed: state.feed.map((edition) =>
            edition.id === id ? { ...edition, isRead: true } : edition,
          ),
        })),
      addSideChat: (chat) => set((state) => ({ sideChats: [chat, ...state.sideChats] })),
      setSideChats: (chats) => set({ sideChats: chats }),
      renameSideChat: (id, title) =>
        set((state) => ({
          sideChats: state.sideChats.map((chat) => (chat.id === id ? { ...chat, title } : chat)),
        })),
      pendingSend: null,
      pendingComposerDraft: null,
      composerFocusRequest: 0,
      requestComposerFocus: () =>
        set((state) => ({ composerFocusRequest: state.composerFocusRequest + 1 })),
      requestSend: ({ threadId, text }) =>
        set({ pendingSend: { threadId, text, id: `send-${Date.now()}` } }),
      consumePendingSend: () => {
        const pending = get().pendingSend;
        if (pending) set({ pendingSend: null });
        return pending;
      },
      requestComposerDraft: (input) =>
        set({
          pendingComposerDraft: {
            ...input,
            id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          },
        }),
      consumePendingComposerDraft: () => {
        const pending = get().pendingComposerDraft;
        if (pending) set({ pendingComposerDraft: null });
        return pending;
      },
      seenSpaceIds: { goals: [], workflows: [], ideas: [], library: [] },
      seenInitialized: { goals: false, workflows: false, ideas: false, library: false },
      markSpaceSeen: (space, ids) =>
        set((state) => {
          const existing = new Set(state.seenSpaceIds[space] ?? []);
          let changed = !state.seenInitialized[space];
          for (const id of ids) {
            if (!existing.has(id)) {
              existing.add(id);
              changed = true;
            }
          }
          if (!changed) return state;
          // Bound stored IDs to latest 200 to keep MMKV compact.
          const merged = [...existing].slice(-200);
          return {
            seenSpaceIds: { ...state.seenSpaceIds, [space]: merged },
            seenInitialized: { ...state.seenInitialized, [space]: true },
          };
        }),
      markAllFeedRead: () =>
        set((state) => ({
          feed: state.feed.map((edition) =>
            edition.isRead ? edition : { ...edition, isRead: true },
          ),
        })),
      pinSideChat: (id, pinned) =>
        set((state) => {
          const next = state.sideChats.map((chat) =>
            chat.id === id ? { ...chat, pinned } : chat,
          );
          // Pinned first, otherwise keep the server's order.
          next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
          return { sideChats: next };
        }),
      removeSideChat: (id) =>
        set((state) => ({
          sideChats: state.sideChats.filter((chat) => chat.id !== id),
          messages: state.messages.filter((message) => message.threadId !== id),
          activeThreadId: state.activeThreadId === id ? 'main' : state.activeThreadId,
        })),
      dismissIdea: (id) => set((state) => ({ ideas: state.ideas.filter((idea) => idea.id !== id) })),
      addIdea: (idea) => set((state) => ({ ideas: [idea, ...state.ideas] })),
      toggleGoalStep: (goalId, stepId) =>
        set((state) => ({
          goals: state.goals.map((goal) => {
            if (goal.id !== goalId) return goal;
            const steps = goal.steps.map((step) =>
              step.id === stepId ? { ...step, done: !step.done } : step,
            );
            // Progress is derived from the checklist so the ring always matches.
            const done = steps.filter((step) => step.done).length;
            const progress = steps.length === 0 ? goal.progress : Math.round((done / steps.length) * 100);
            return { ...goal, steps, progress };
          }),
        })),
      addGoal: (goal) => set((state) => ({ goals: [goal, ...state.goals] })),
      addArtifact: (artifact) => set((state) => ({ artifacts: [artifact, ...state.artifacts] })),
      upsertWorkflow: (workflow) =>
        set((state) => ({
          workflows: state.workflows.some((item) => item.id === workflow.id)
            ? state.workflows.map((item) => (item.id === workflow.id ? { ...item, ...workflow } : item))
            : [workflow, ...state.workflows],
        })),
      setWorkflows: (workflows) => set({ workflows }),
      setWorkflowEnabledLocal: (id, enabled) =>
        set((state) => ({
          workflows: state.workflows.map((item) => (item.id === id ? { ...item, enabled } : item)),
        })),
      setApprovalStatus: (approvalId, approvalStatus) => {
        let updated: ChatMessage | null = null;
        set((state) => {
          const wasPending = state.messages.some(
            (message) =>
              message.approval?.approvalId === approvalId && message.approval.status === 'pending',
          );
          const messages = state.messages.map((message) => {
            if (message.approval?.approvalId !== approvalId) return message;
            updated = { ...message, approval: { ...message.approval, status: approvalStatus } };
            return updated;
          });
          const pendingApprovalCount = wasPending
            ? Math.max(0, state.status.pendingApprovalCount - 1)
            : state.status.pendingApprovalCount;
          return {
            messages,
            status: {
              ...state.status,
              pendingApprovalCount,
              state:
                pendingApprovalCount > 0
                  ? 'waiting_approval'
                  : approvalStatus === 'approved'
                    ? 'working'
                    : 'idle',
              statusText:
                pendingApprovalCount > 0
                  ? '等待你的批准'
                  : approvalStatus === 'approved'
                    ? '已批准，继续执行'
                    : '操作已取消',
            },
          };
        });
        if (updated) persistMessage(updated);
        // Fire after state is committed so the handler can read the new status.
        approvalOutcomeHandler?.(approvalId, approvalStatus);
      },
      applyRemoteApprovalStatus: (approvalId, approvalStatus) => {
        let updated: ChatMessage | null = null;
        set((state) => {
          const wasPending = state.messages.some(
            (message) =>
              message.approval?.approvalId === approvalId && message.approval.status === 'pending',
          );
          const messages = state.messages.map((message) => {
            if (message.approval?.approvalId !== approvalId) return message;
            updated = { ...message, approval: { ...message.approval, status: approvalStatus } };
            return updated;
          });
          const pendingApprovalCount = wasPending
            ? Math.max(0, state.status.pendingApprovalCount - 1)
            : state.status.pendingApprovalCount;
          return {
            messages,
            status: {
              ...state.status,
              pendingApprovalCount,
              ...(state.status.state === 'waiting_approval' && pendingApprovalCount === 0
                ? {
                    state: approvalStatus === 'approved' ? ('working' as const) : ('idle' as const),
                    statusText:
                      approvalStatus === 'approved'
                        ? '已批准，继续执行'
                        : approvalStatus === 'expired'
                          ? '审批已过期'
                          : '操作已取消',
                  }
                : {}),
            },
          };
        });
        if (updated) persistMessage(updated);
      },
      revertApprovalPending: (approvalId) => {
        let updated: ChatMessage | null = null;
        set((state) => {
          const exists = state.messages.some(
            (message) => message.approval?.approvalId === approvalId,
          );
          if (!exists) return state;
          const messages = state.messages.map((message) => {
            if (message.approval?.approvalId !== approvalId) return message;
            updated = { ...message, approval: { ...message.approval, status: 'pending' } };
            return updated;
          });
          const pendingApprovalCount = messages.filter(
            (m) => m.approval?.status === 'pending',
          ).length;
          return {
            messages,
            status: {
              ...state.status,
              pendingApprovalCount,
              state: pendingApprovalCount > 0 ? 'waiting_approval' : state.status.state,
              statusText: pendingApprovalCount > 0 ? '等待你的批准' : state.status.statusText,
            },
          };
        });
        if (updated) persistMessage(updated);
      },
      setApprovalScope: (approvalId, scope) =>
        set((state) => ({
          messages: state.messages.map((message) =>
            message.approval?.approvalId === approvalId
              ? { ...message, approval: { ...message.approval, selectedScope: scope } }
              : message,
          ),
        })),
      updatePermissionCard: (messageId, patch) => {
        let updated: ChatMessage | null = null;
        set((state) => ({
          messages: state.messages.map((message) => {
            if (message.id !== messageId || !message.permission) return message;
            updated = {
              ...message,
              permission: { ...message.permission, ...patch },
            };
            return updated;
          }),
        }));
        if (updated) persistMessage(updated);
      },
      revokePermission: (id) =>
        set((state) => ({ permissions: state.permissions.filter((item) => item.id !== id) })),
      cloudModels: [],
      modelPreference: { mode: 'auto', modelId: null, thinkingLevel: 'medium' },
      threadModelOverrides: {},
      setCloudModelsState: (cloudModels, modelPreference) =>
        set({ cloudModels, modelPreference }),
      setModelPreference: (patch) =>
        set((state) => {
          const nextMode = patch.mode ?? state.modelPreference.mode;
          const nextModelId =
            patch.modelId !== undefined
              ? patch.modelId
              : nextMode === 'auto'
                ? null
                : state.modelPreference.modelId;
          return {
            modelPreference: {
              mode: nextMode === 'manual' && nextModelId ? 'manual' : 'auto',
              modelId: nextMode === 'auto' ? null : nextModelId,
              thinkingLevel: patch.thinkingLevel ?? state.modelPreference.thinkingLevel,
            },
          };
        }),
      setThreadModelOverride: (threadId, override) =>
        set((state) => {
          const next = { ...state.threadModelOverrides };
          if (!override) {
            delete next[threadId];
          } else {
            next[threadId] = override;
          }
          return { threadModelOverrides: next };
        }),
    }),
    {
      // v5: messages moved to SQLite. The key is bumped so an old MMKV blob
      // does not resurrect a transcript that SQLite now owns.
      name: 'muse-store-v5',
      storage,
      // Messages are excluded from MMKV entirely: serializing the whole array
      // on every streamed token was the performance problem SQLite exists to
      // fix. They are hydrated from SQLite at startup instead.
      partialize: (state) => {
        // `status` and `emotionPulse` are runtime state: persisting them made a
        // killed app come back showing "思考中…" forever. They are repopulated
        // by the poll and by live events.
        const {
          messages: _messages,
          status: _status,
          emotionPulse: _emotionPulse,
          activeTool: _activeTool,
          ...persisted
        } = state;
        return persisted;
      },
    },
  ),
);
