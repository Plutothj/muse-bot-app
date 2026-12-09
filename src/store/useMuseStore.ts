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
  FeedEdition,
  GoalItem,
  IdeaCard,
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
  /**
   * Bumped when a card asks for the keyboard. A counter, not a boolean: two
   * consecutive requests must both focus, and a boolean would be a no-op the
   * second time because the value would not change.
   */
  composerFocusRequest: number;
  requestComposerFocus: () => void;
  requestSend: (input: { threadId: string; text: string }) => void;
  consumePendingSend: () => { threadId: string; text: string; id: string } | null;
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
  applyRemoteApprovalStatus: (approvalId: string, status: 'approved' | 'rejected') => void;
  setApprovalScope: (approvalId: string, scope: ApprovalPayload['selectedScope']) => void;
  revokePermission: (id: string) => void;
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
 * Server history and the live SSE stream identify the same message
 * differently: the stream uses `msg-<uuid>` / `user-<ts>` ids, while
 * `GET /v1/messages` returns its own row id (a nanoid). Merging by id alone
 * therefore stored every turn twice — two identical replies, two identical
 * user bubbles. These helpers recognise the two origins and collapse only
 * cross-origin copies of the same text.
 */
const TEXT_DEDUPE_WINDOW_MS = 15 * 60 * 1000;
/**
 * User bubbles are only duplicated by the optimistic/server mirror, which is
 * written seconds apart. A tight window keeps a genuine repeated "好的" sent a
 * few minutes later from being swallowed.
 */
const USER_DEDUPE_WINDOW_MS = 90 * 1000;

function normalizedText(message: ChatMessage): string {
  return (message.content ?? '').replace(/\s+/g, ' ').trim();
}

function messageIdOrigin(id: string): 'optimistic' | 'stream' | 'server' | 'other' {
  if (id.startsWith('user-')) return 'optimistic';
  if (id.startsWith('msg-')) return 'stream';
  if (!id.includes('-')) return 'server';
  return 'other';
}

/**
 * Collapses the local/server mirror of the same turn.
 *
 * Messages are sorted oldest-first at the call site. Within each role+text
 * group, every local copy (optimistic user bubble / streamed assistant reply)
 * is paired with the *nearest* server copy inside the window, so the same text
 * sent twice still pairs one-to-one instead of all copies collapsing into the
 * first one.
 */
function dedupeThreadMessages(messages: ChatMessage[]): {
  messages: ChatMessage[];
  removed: string[];
} {
  const groups = new Map<string, number[]>();

  messages.forEach((message, index) => {
    if (message.kind !== 'text') return;
    const text = normalizedText(message);
    if (!text) return;
    const key = `${message.role}\u0000${text}`;
    const indices = groups.get(key);
    if (indices) indices.push(index);
    else groups.set(key, [index]);
  });

  const removed = new Set<string>();

  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    const role = messages[indices[0]].role;
    const windowMs = role === 'user' ? USER_DEDUPE_WINDOW_MS : TEXT_DEDUPE_WINDOW_MS;
    const paired = new Set<number>();

    for (const index of indices) {
      if (paired.has(index)) continue;
      const local = messages[index];
      const localOrigin = messageIdOrigin(local.id);
      const localIsMirror = role === 'user' ? localOrigin === 'optimistic' : localOrigin === 'stream';
      if (!localIsMirror) continue;

      let bestIndex = -1;
      let bestGap = Number.POSITIVE_INFINITY;

      for (const candidateIndex of indices) {
        if (candidateIndex === index || paired.has(candidateIndex)) continue;
        const candidate = messages[candidateIndex];
        const candidateOrigin = messageIdOrigin(candidate.id);
        const candidateIsServer =
          role === 'user' ? candidateOrigin !== 'optimistic' : candidateOrigin === 'server';
        if (!candidateIsServer) continue;

        const gap = Math.abs(
          Date.parse(local.createdAt) - Date.parse(candidate.createdAt),
        );
        if (gap <= windowMs && gap < bestGap) {
          bestGap = gap;
          bestIndex = candidateIndex;
        }
      }

      if (bestIndex < 0) continue;

      paired.add(index);
      paired.add(bestIndex);

      // Keep the earlier copy (usually the server row, timestamped at request
      // time) and drop the mirror.
      const keepIndex =
        Date.parse(messages[index].createdAt) <= Date.parse(messages[bestIndex].createdAt)
          ? index
          : bestIndex;
      removed.add(messages[keepIndex === index ? bestIndex : index].id);
    }
  }

  return {
    messages: messages.filter((message) => !removed.has(message.id)),
    removed: [...removed],
  };
}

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

        const state = get();
        const known = new Set(state.messages.map((message) => message.id));
        const additions = incoming.filter((message) => !known.has(message.id));

        // Run the dedupe even when every id is already known: an older build
        // may already have both copies on disk, and this merge is the cleanup
        // pass that removes the redundant row.
        const merged = [...state.messages, ...additions].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
        const thread = merged.filter((message) => message.threadId === threadId);
        const others = merged.filter((message) => message.threadId !== threadId);
        const { messages: threadKept, removed } = dedupeThreadMessages(thread);

        const removedIds = new Set(removed);
        const survivors = additions.filter((message) => !removedIds.has(message.id));
        if (survivors.length > 0) persistMessages(survivors);
        for (const id of removed) removePersistedMessage(id);

        if (additions.length === 0 && removed.length === 0) return;

        // Keep the transcript chronological: server rows may predate local ones.
        set({
          messages: [...others, ...threadKept].sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          ),
        });
      },
      addMessage: (message) => {
        // SQLite is the durable copy; the array stays for rendering.
        persistMessage(message);
        set((state) => {
          const messages = [...state.messages, message];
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
        set((state) => {
          const wasPending = state.messages.some(
            (message) =>
              message.approval?.approvalId === approvalId && message.approval.status === 'pending',
          );
          const messages = state.messages.map((message) =>
            message.approval?.approvalId === approvalId
              ? { ...message, approval: { ...message.approval, status: approvalStatus } }
              : message,
          );
          const pendingApprovalCount = wasPending
            ? Math.max(0, state.status.pendingApprovalCount - 1)
            : state.status.pendingApprovalCount;
          return {
            messages,
            status: {
              ...state.status,
              pendingApprovalCount,
              // Another card may still be waiting; only the last one falls back
              // to the run's own state.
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
        // Fire after state is committed so the handler can read the new status.
        approvalOutcomeHandler?.(approvalId, approvalStatus);
      },
      applyRemoteApprovalStatus: (approvalId, approvalStatus) => {
        set((state) => {
          const wasPending = state.messages.some(
            (message) =>
              message.approval?.approvalId === approvalId && message.approval.status === 'pending',
          );
          const messages = state.messages.map((message) =>
            message.approval?.approvalId === approvalId
              ? { ...message, approval: { ...message.approval, status: approvalStatus } }
              : message,
          );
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
                    statusText: approvalStatus === 'approved' ? '已批准，继续执行' : '操作已取消',
                  }
                : {}),
            },
          };
        });
      },
      setApprovalScope: (approvalId, scope) =>
        set((state) => ({
          messages: state.messages.map((message) =>
            message.approval?.approvalId === approvalId
              ? { ...message, approval: { ...message.approval, selectedScope: scope } }
              : message,
          ),
        })),
      revokePermission: (id) =>
        set((state) => ({ permissions: state.permissions.filter((item) => item.id !== id) })),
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
