/**
 * Bridges AI SDK `data-*` stream parts into the Muse store.
 *
 * The backend emits rich cards as data parts (tool progress, approvals,
 * artifacts, A2UI, parallel plans, workflow proposals). `useChat` keeps them in
 * message.parts, but the transcript renders the persisted Muse store — so each
 * part is mirrored into a structured ChatMessage exactly once.
 */
import type { UIMessage } from 'ai';

import { useA2UIStore } from '@/src/components/a2ui/useA2UIStore';
import type { A2UIMessage } from '@/src/components/a2ui/types';
import { writeSpace } from '@/src/db/spaceCache';
import { EMOTION_CUES } from '@/src/services/agentStatus';
import { presentProactiveAlert } from '@/src/services/context/deliverProactive';
import { persistMessage } from '@/src/services/messagePersistence';
import { humanizeToolLabel } from '@/src/services/toolLabels';
import { useMuseStore } from '@/src/store/useMuseStore';
import type {
  ApprovalPayload,
  ArtifactRef,
  ChatMessage,
  ChoiceCardPayload,
  InputCardPayload,
  ParallelPlanState,
  ReasoningPayload,
  WorkflowRecord,
} from '@/src/types/muse';

type DataPart = { type: string; id?: string; data?: unknown };

const seen = new Set<string>();

function dedupeKey(threadId: string, part: DataPart, messageId: string): string {
  return `${threadId}:${messageId}:${part.type}:${part.id ?? JSON.stringify(part.data)?.slice(0, 64) ?? ''}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Converts an approval card payload from the server into the local shape. */
function toApproval(data: Record<string, unknown>): ApprovalPayload {
  const allowed = Array.isArray(data.allowedScopes)
    ? (data.allowedScopes as ApprovalPayload['allowedScopes'])
    : (['once', 'task', 'always'] as ApprovalPayload['allowedScopes']);
  return {
    approvalId: String(data.approvalId ?? ''),
    actionType: (data.actionType as ApprovalPayload['actionType']) ?? 'other',
    serviceName: String(data.serviceName ?? 'Muse'),
    title: String(data.title ?? '需要你的批准'),
    riskLevel: (data.riskLevel as ApprovalPayload['riskLevel']) ?? 'medium',
    details: Array.isArray(data.details)
      ? (data.details as Array<{ label: string; value: string }>)
      : [],
    allowedScopes: allowed,
    selectedScope: (data.selectedScope as ApprovalPayload['selectedScope']) ?? 'once',
    status: (data.status as ApprovalPayload['status']) ?? 'pending',
  };
}

function toArtifact(data: Record<string, unknown>): ArtifactRef {
  return {
    id: String(data.id ?? `artifact-${Date.now()}`),
    title: String(data.title ?? 'Artifact'),
    type: (data.type as ArtifactRef['type']) ?? 'document',
    summary: String(data.summary ?? ''),
    htmlContent: data.htmlContent ? String(data.htmlContent) : undefined,
    fileUrl: data.fileUrl ? String(data.fileUrl) : undefined,
    goalId: data.goalId ? String(data.goalId) : undefined,
    updatedAt: String(data.updatedAt ?? new Date().toISOString()),
  };
}

/**
 * Applies one data part. Returns true when the part produced a visible message,
 * so the caller can decide whether to keep scanning.
 */
export function applyDataPart(part: DataPart, threadId: string, messageId: string): boolean {
  const key = dedupeKey(threadId, part, messageId);

  switch (part.type) {
    case 'data-tool-progress': {
      const data = asRecord(part.data);
      const toolName = String(data.toolName ?? data.tool ?? data.name ?? data.label ?? 'tool');
      const toolCallId = String(data.toolCallId || part.id || `${messageId}:${toolName}`);
      // Replay / old persisted events can carry the raw function name as the
      // label. Normalise here so the pill, its merge key and SQLite all store
      // the same Chinese text.
      const label = humanizeToolLabel(String(data.label ?? toolName));
      const status =
        data.status === 'running' ? 'running' : data.status === 'error' ? 'error' : 'done';
      const store = useMuseStore.getState();

      if (status === 'running') {
        useMuseStore.setState({ activeTool: toolName });
      } else {
        useMuseStore.setState((state) => ({
          activeTool: state.activeTool === toolName ? null : state.activeTool,
        }));
        if (status === 'error') store.pulseEmotion(EMOTION_CUES.taskFailed, 2200);
      }

      const existing = store.messages.find(
        (message) => message.kind === 'tool_progress' && message.id === `tool-${toolCallId}`,
      );
      if (existing) {
        const step = (existing.toolSteps ?? []).find((item) => item.id === toolCallId);
        // Terminal is sticky. `syncLiveDataParts` replays every data part on
        // each streamed token, so the old `running` frame arrives *again*
        // after the result; without this guard it flipped the pill back to
        // orange and recomputed duration from the original start on every
        // replay. Only the transition out of `running` is news.
        if (!step || step.status !== 'running') return false;

        const now = Date.now();
        const updated: ChatMessage = {
          ...existing,
          content: label,
          toolSteps: (existing.toolSteps ?? []).map((item) =>
            item.id === toolCallId
              ? {
                  ...item,
                  label,
                  status,
                  durationMs: item.startedAt === undefined ? item.durationMs : now - item.startedAt,
                }
              : item,
          ),
        };
        useMuseStore.setState((state) => ({
          messages: state.messages.map((message) =>
            message.id === existing.id ? updated : message,
          ),
        }));
        // The `running` frame was written to SQLite by `addMessage`; without
        // this write the database kept it forever, so a cold start resurrected
        // the orange dot even though the live turn had finished.
        persistMessage(updated);
        return false;
      }
      store.addMessage({
        id: `tool-${toolCallId}`,
        threadId,
        role: 'agent',
        kind: 'tool_progress',
        content: label,
        createdAt: new Date().toISOString(),
        // Anchors the pill to the assistant turn that produced it, so the
        // transcript can render it above that turn's reply regardless of the
        // server/client timestamp gap.
        parentMessageId: messageId,
        toolSteps: [
          {
            id: toolCallId,
            label,
            status,
            startedAt: status === 'running' ? Date.now() : undefined,
          },
        ],
      });
      return true;
    }

    case 'data-approval-request': {
      if (seen.has(key)) return false;
      seen.add(key);
      const approval = toApproval(asRecord(part.data));
      if (!approval.approvalId) return false;
      const store = useMuseStore.getState();
      const dedupe = store.messages.find(
        (message) => message.approval?.approvalId === approval.approvalId,
      );
      if (dedupe) return false;
      store.addMessage({
        id: `approval-msg-${approval.approvalId}`,
        threadId,
        role: 'agent',
        kind: 'approval_request',
        createdAt: new Date().toISOString(),
        approval,
      });
      // A *pending* card is what raises the header into 等待批准; one that is
      // already resolved must not (the condition used to be inverted).
      if (approval.status === 'pending') {
        useMuseStore.setState((state) => ({
          status: {
            ...state.status,
            state: 'waiting_approval',
            statusText: '等待你的批准',
            pendingApprovalCount: state.status.pendingApprovalCount + 1,
          },
        }));
      }
      return true;
    }

    case 'data-artifact-card': {
      if (seen.has(key)) return false;
      seen.add(key);
      const artifact = toArtifact(asRecord(part.data));
      const store = useMuseStore.getState();
      if (!store.artifacts.some((item) => item.id === artifact.id)) store.addArtifact(artifact);
      store.addMessage({
        id: `artifact-msg-${artifact.id}`,
        threadId,
        role: 'agent',
        kind: 'artifact_card',
        createdAt: new Date().toISOString(),
        artifact,
      });
      return true;
    }

    case 'data-a2ui': {
      const data = asRecord(part.data);
      // Accept both a bare A2UI message and a wrapped { message }.
      const payload = (data.message ?? data) as A2UIMessage;
      const surfaceId =
        'createSurface' in payload
          ? payload.createSurface.surfaceId
          : 'surfaceId' in payload
            ? String((payload as { surfaceId?: string }).surfaceId)
            : undefined;
      if (!('createSurface' in payload) && !('updateComponents' in payload)) return false;
      useA2UIStore.getState().applyMessage(payload);
      if (surfaceId && !seen.has(`a2ui:${surfaceId}`)) {
        seen.add(`a2ui:${surfaceId}`);
        useMuseStore.getState().addMessage({
          id: `a2ui-${surfaceId}`,
          threadId,
          role: 'agent',
          kind: 'a2ui_surface',
          a2uiSurfaceId: surfaceId,
          createdAt: new Date().toISOString(),
        });
        return true;
      }
      return false;
    }

    case 'data-parallel-plan': {
      const plan = asRecord(part.data) as unknown as ParallelPlanState;
      if (!plan?.planId) return false;
      const messageIdForPlan = `plan-${plan.planId}`;
      const store = useMuseStore.getState();
      // A plan with any running lane owns the header face: 36 联网加载 reads as
      // "several things are happening in parallel" better than 32 处理中.
      const anyRunning = (plan.tasks ?? []).some(
        (task) => task.status === 'running' || task.status === 'waiting_approval',
      );
      useMuseStore.setState({ activeTool: anyRunning ? 'parallel_plan' : null });
      const existing = store.messages.find((message) => message.id === messageIdForPlan);
      if (existing) {
        useMuseStore.setState((state) => ({
          messages: state.messages.map((message) =>
            message.id === messageIdForPlan ? { ...message, plan } : message,
          ),
        }));
        return false;
      }
      store.addMessage({
        id: messageIdForPlan,
        threadId: plan.threadId ?? threadId,
        role: 'agent',
        kind: 'parallel_plan',
        createdAt: plan.updatedAt ?? new Date().toISOString(),
        plan,
      });
      return true;
    }

    case 'data-choice-card': {
      // Keyed by interactionId, not by content: the same part can be replayed
      // on re-render, and a duplicate card asks the same question twice.
      const data = asRecord(part.data);
      const interactionId = String(data.interactionId ?? '');
      if (!interactionId) return false;
      const messageId = `choice-msg-${interactionId}`;
      if (seen.has(messageId)) return false;
      seen.add(messageId);

      const status = String(data.status ?? 'pending');
      const card: ChoiceCardPayload = {
        interactionId,
        threadId: String(data.threadId ?? threadId),
        title: String(data.title ?? '请选择'),
        subtitle: data.subtitle ? String(data.subtitle) : undefined,
        mode: data.mode === 'multi' ? 'multi' : 'single',
        allowFreeText: data.allowFreeText !== false,
        options: Array.isArray(data.options)
          ? (data.options as ChoiceCardPayload['options']).filter(
              (option) => option?.id && option?.label,
            )
          : [],
        status:
          status === 'resolved' ||
          status === 'rejected' ||
          status === 'expired' ||
          status === 'superseded' ||
          status === 'submitting'
            ? status
            : 'pending',
        createdAt: String(data.createdAt ?? new Date().toISOString()),
      };
      // Fewer than two options is not a choice — the model should have just
      // answered instead of rendering a one-item list.
      if (card.options.length < 2) return false;

      useMuseStore.getState().addMessage({
        id: messageId,
        threadId: card.threadId,
        role: 'agent',
        kind: 'choice_card',
        createdAt: card.createdAt,
        choice: card,
      });
      return true;
    }

    case 'data-input-card': {
      const data = asRecord(part.data);
      const interactionId = String(data.interactionId ?? '');
      if (!interactionId) return false;
      const messageId = `input-msg-${interactionId}`;
      if (seen.has(messageId)) return false;
      seen.add(messageId);

      const fields = Array.isArray(data.fields)
        ? (data.fields as InputCardPayload['fields']).filter((field) => field?.name && field?.label)
        : [];
      // An empty form would render a submit button that submits nothing.
      if (fields.length === 0) return false;

      useMuseStore.getState().addMessage({
        id: messageId,
        threadId: String(data.threadId ?? threadId),
        role: 'agent',
        kind: 'input_card',
        createdAt: String(data.createdAt ?? new Date().toISOString()),
        input: {
          interactionId,
          threadId: String(data.threadId ?? threadId),
          title: String(data.title ?? '需要补充信息'),
          subtitle: data.subtitle ? String(data.subtitle) : undefined,
          submitLabel: String(data.submitLabel ?? '提交'),
          fields,
          status: 'pending',
          createdAt: String(data.createdAt ?? new Date().toISOString()),
        },
      });
      return true;
    }

    case 'data-takeover-card': {
      const data = asRecord(part.data);
      const interactionId = String(data.interactionId ?? '');
      if (!interactionId || !data.reason) return false;
      const messageId = `takeover-msg-${interactionId}`;
      if (seen.has(messageId)) return false;
      seen.add(messageId);

      useMuseStore.getState().addMessage({
        id: messageId,
        threadId: String(data.threadId ?? threadId),
        role: 'agent',
        kind: 'takeover_card',
        createdAt: String(data.createdAt ?? new Date().toISOString()),
        takeover: {
          interactionId,
          threadId: String(data.threadId ?? threadId),
          title: String(data.title ?? '需要你亲自操作一步'),
          reason: String(data.reason),
          targetApp: data.targetApp ? String(data.targetApp) : undefined,
          resumeHint: data.resumeHint ? String(data.resumeHint) : undefined,
          status: 'pending',
          createdAt: String(data.createdAt ?? new Date().toISOString()),
        },
      });
      return true;
    }

    case 'data-workflow-proposal': {
      if (seen.has(key)) return false;
      seen.add(key);
      const data = asRecord(part.data);
      const workflow: WorkflowRecord = {
        id: String(data.id ?? ''),
        name: String(data.name ?? '自动化流程'),
        description: String(data.description ?? ''),
        enabled: Boolean(data.enabled),
        trigger: (data.trigger as WorkflowRecord['trigger']) ?? {
          type: 'manual',
          humanLabel: '手动触发',
        },
        steps: Array.isArray(data.steps) ? (data.steps as WorkflowRecord['steps']) : [],
        outputSurface: (data.outputSurface as WorkflowRecord['outputSurface']) ?? 'feed',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (!workflow.id) return false;
      const store = useMuseStore.getState();
      store.addMessage({
        id: `workflow-msg-${workflow.id}`,
        threadId,
        role: 'agent',
        kind: 'workflow_proposal',
        createdAt: new Date().toISOString(),
        workflow,
      });
      store.upsertWorkflow(workflow);
      void writeSpace('workflows', useMuseStore.getState().workflows).catch(() => undefined);
      return true;
    }

    case 'data-proactive-notice': {
      const data = asRecord(part.data);
      const text = String(data.text ?? '');
      if (!text || seen.has(key)) return false;
      seen.add(key);
      useMuseStore.getState().addMessage({
        id: `proactive-${messageId}`,
        threadId,
        role: 'agent',
        kind: 'proactive_notice',
        content: text,
        proactiveSource: data.source ? String(data.source) : undefined,
        createdAt: new Date().toISOString(),
      });
      // Server-sent proactive notices used to land in chat silently — the
      // local engine path alerts, this path never did. Same single funnel.
      void presentProactiveAlert({
        title: data.title ? String(data.title) : 'Muse 主动提醒',
        body: text,
        eventType: data.source ? String(data.source) : undefined,
        dedupTopic: data.dedupTopic ? String(data.dedupTopic) : undefined,
        threadId,
      }).catch(() => undefined);
      return true;
    }

    case 'data-reasoning': {
      const data = asRecord(part.data);
      const reasoningId = String(data.reasoningId || part.id || `${messageId}:reasoning`);
      const text = typeof data.text === 'string' ? data.text : '';
      const status: 'thinking' | 'done' = data.status === 'done' ? 'done' : 'thinking';
      const durationMs =
        typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
          ? data.durationMs
          : undefined;

      if (status === 'done' && !text.trim()) return false;

      const store = useMuseStore.getState();
      const targetId = `rsn-${reasoningId}`;
      const existing = store.messages.find(
        (message) => message.kind === 'reasoning' && message.id === targetId,
      );

      if (existing?.reasoning) {
        const prev = existing.reasoning;
        if (prev.status === 'done' && status === 'thinking') return false;
        const nextText =
          text.length >= prev.text.length || status === 'done' ? text : prev.text;
        const nextDuration = durationMs ?? prev.durationMs;
        if (
          prev.status === status &&
          prev.text === nextText &&
          prev.durationMs === nextDuration
        ) {
          return false;
        }
        const updated: ChatMessage = {
          ...existing,
          content: nextText,
          reasoning: {
            id: reasoningId,
            text: nextText,
            status,
            ...(nextDuration !== undefined ? { durationMs: nextDuration } : {}),
          },
        };
        useMuseStore.setState((state) => ({
          messages: state.messages.map((message) =>
            message.id === existing.id ? updated : message,
          ),
        }));
        if (status === 'done') persistMessage(updated);
        return false;
      }

      const payload: ReasoningPayload = {
        id: reasoningId,
        text,
        status,
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
      store.addMessage({
        id: targetId,
        threadId,
        role: 'agent',
        kind: 'reasoning',
        content: text,
        parentMessageId: messageId,
        createdAt: new Date().toISOString(),
        reasoning: payload,
      });
      return true;
    }

    case 'data-approval-result': {
      const data = asRecord(part.data);
      const approvalId = String(data.approvalId ?? '');
      const status = data.status === 'approved' ? 'approved' : 'rejected';
      if (!approvalId) return false;
      useMuseStore.getState().applyRemoteApprovalStatus(approvalId, status);
      // 38 拒绝/受限 vs 19 满意: the face should answer the decision even when
      // it was made on another device.
      useMuseStore
        .getState()
        .pulseEmotion(
          status === 'rejected' ? EMOTION_CUES.actionRejected : EMOTION_CUES.satisfied,
          status === 'rejected' ? 2000 : 1500,
        );
      return false;
    }

    default:
      return false;
  }
}

/** Mirrors every data part currently present in the live AI SDK messages. */
export function syncLiveDataParts(messages: UIMessage[], threadId: string): void {
  for (const message of messages) {
    const parts = (message.parts ?? []) as Array<{ type?: string; id?: string; data?: unknown }>;
    for (const part of parts) {
      if (!part?.type?.startsWith('data-')) continue;
      applyDataPart({ type: part.type, id: part.id, data: part.data }, threadId, message.id);
    }
  }
}

/**
 * Extracts folded `tool_progress` ChatMessages from persisted or live `parts`.
 *
 * Used by both `/v1/messages` backfill and `/v1/messages/:id/resume` so tool
 * pills never vanish after backgrounding or app restarts.
 */
export function extractToolProgressMessages(
  parts: unknown[],
  opts: {
    threadId: string;
    parentMessageId: string;
    createdAt: string;
    preserveRunning?: boolean;
  },
): ChatMessage[] {
  const byCallId = new Map<
    string,
    { id: string; label: string; status: 'running' | 'done' | 'error' }
  >();
  const order: string[] = [];

  for (let idx = 0; idx < parts.length; idx += 1) {
    const raw = parts[idx];
    if (!raw || typeof raw !== 'object') continue;
    const part = raw as { type?: unknown; id?: unknown; data?: unknown };
    if (part.type !== 'data-tool-progress') continue;
    const data = asRecord(part.data);
    const toolName = String(data.toolName ?? data.tool ?? data.name ?? data.label ?? 'tool');
    const toolCallId = String(
      data.toolCallId || part.id || `${opts.parentMessageId}:${toolName}:${idx}`,
    );
    const label = humanizeToolLabel(String(data.label ?? toolName));
    const rawStatus =
      data.status === 'running' ? 'running' : data.status === 'error' ? 'error' : 'done';
    const status =
      rawStatus === 'running' && !opts.preserveRunning ? ('done' as const) : rawStatus;

    if (!byCallId.has(toolCallId)) {
      order.push(toolCallId);
      byCallId.set(toolCallId, { id: toolCallId, label, status });
    } else {
      const prev = byCallId.get(toolCallId)!;
      byCallId.set(toolCallId, {
        id: toolCallId,
        label: label || prev.label,
        status: rawStatus === 'running' && prev.status !== 'running' ? prev.status : status,
      });
    }
  }

  const baseMs = Date.parse(opts.createdAt);
  const validBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  return order.map((callId, idx) => {
    const entry = byCallId.get(callId)!;
    return {
      id: `tool-${callId}`,
      threadId: opts.threadId,
      role: 'agent',
      kind: 'tool_progress',
      content: entry.label,
      parentMessageId: opts.parentMessageId,
      createdAt: new Date(Math.max(0, validBase - Math.max(order.length, 10) + idx)).toISOString(),
      toolSteps: [entry],
    };
  });
}

/**
 * Extracts folded `reasoning` ChatMessages from persisted or live `parts`.
 */
export function extractReasoningMessages(
  parts: unknown[],
  opts: {
    threadId: string;
    parentMessageId: string;
    createdAt: string;
    preserveRunning?: boolean;
  },
): ChatMessage[] {
  const byId = new Map<string, ReasoningPayload>();
  const order: string[] = [];

  for (let idx = 0; idx < parts.length; idx += 1) {
    const raw = parts[idx];
    if (!raw || typeof raw !== 'object') continue;
    const part = raw as { type?: unknown; id?: unknown; data?: unknown };
    if (part.type !== 'data-reasoning') continue;
    const data = asRecord(part.data);
    const reasoningId = String(
      data.reasoningId || part.id || `${opts.parentMessageId}:reasoning:${idx}`,
    );
    const text = typeof data.text === 'string' ? data.text : '';
    const rawStatus: 'thinking' | 'done' = data.status === 'done' ? 'done' : 'thinking';
    const status: 'thinking' | 'done' =
      rawStatus === 'thinking' && !opts.preserveRunning ? 'done' : rawStatus;
    const durationMs =
      typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
        ? data.durationMs
        : undefined;

    if (!byId.has(reasoningId)) {
      order.push(reasoningId);
      byId.set(reasoningId, {
        id: reasoningId,
        text,
        status,
        ...(durationMs !== undefined ? { durationMs } : {}),
      });
    } else {
      const prev = byId.get(reasoningId)!;
      byId.set(reasoningId, {
        id: reasoningId,
        text: text.length >= prev.text.length ? text : prev.text,
        status: prev.status === 'done' ? 'done' : status,
        ...(durationMs !== undefined
          ? { durationMs }
          : prev.durationMs !== undefined
            ? { durationMs: prev.durationMs }
            : {}),
      });
    }
  }

  const baseMs = Date.parse(opts.createdAt);
  const validBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  const out: ChatMessage[] = [];
  let seq = 0;
  for (const reasoningId of order) {
    const entry = byId.get(reasoningId)!;
    if (entry.status === 'done' && !entry.text.trim()) continue;
    out.push({
      id: `rsn-${reasoningId}`,
      threadId: opts.threadId,
      role: 'agent',
      kind: 'reasoning',
      content: entry.text,
      parentMessageId: opts.parentMessageId,
      // Slightly before tool pills (-20ms offset window) so thinking renders first.
      createdAt: new Date(Math.max(0, validBase - 25 + seq)).toISOString(),
      reasoning: entry,
    });
    seq += 1;
  }
  return out;
}

/** Clears the dedupe set (used when a thread is reset). */
export function resetDataPartSync(): void {
  seen.clear();
}

export type { ChatMessage };
