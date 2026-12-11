import type { UIMessage } from 'ai';
import { ChatAttachmentImage } from '@/src/components/chat/ChatAttachmentImage';
import { equalAttachmentValues } from '@/src/services/chatAttachments';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  Check,
  CheckCircle2,
  Copy,
  ChevronDown,
  Volume2,
  ExternalLink,
  FileText,
  Globe,
  LayoutDashboard,
  MousePointerClick,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { memo, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useMessageActions } from '@/src/components/chat/MessageActionSheet';
import { extractEmotionTag } from '@/src/services/agentStatus';
import { useMarkdown, type MarkedStyles } from 'react-native-marked';

import { A2UISurfaceRenderer } from '@/src/components/a2ui/A2UISurfaceRenderer';
import { ConfirmationMark } from '@/src/components/animations/ConfirmationMark';
import { MarkdownBody } from '@/src/components/chat/MarkdownBody';
import { speakBriefing } from '@/src/services/device/deviceActions';
import { humanizeToolLabel } from '@/src/services/toolLabels';
import { apiFetch } from '@/src/api/http';
import { showToast } from '@/src/services/toast';
import { useProactiveStore } from '@/src/store/useProactiveStore';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { ParallelPlanCard } from '@/src/components/chat/ParallelPlanCard';
import { ChoiceCard } from '@/src/components/chat/ChoiceCard';
import { InputCard } from '@/src/components/chat/InputCard';
import { PermissionCard } from '@/src/components/chat/PermissionCard';
import { TakeoverCard } from '@/src/components/chat/TakeoverCard';
import {
  focusComposerForChoice,
  resolveChoiceCard,
  resolveTakeoverCard,
  skipInputCard,
  submitInputCard,
} from '@/src/services/choiceCards';
import { WorkflowProposalCard } from '@/src/components/chat/WorkflowProposalCard';
import { useMuseStore } from '@/src/store/useMuseStore';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';
import type {
  ApprovalPayload,
  ArtifactRef,
  BrowserLivePayload,
  ChatMessage,
  ChoiceCardPayload,
  InputCardPayload,
  TakeoverCardPayload,
  ParallelPlanState,
  PermissionCardPayload,
  ReasoningPayload,
  WorkflowRecord,
} from '@/src/types/muse';
import { repairIncompleteSyntax } from '@/src/services/streamBlocks';

const RAIL_WIDTH = '86%' as const;
const USER_WIDTH = '74%' as const;
/** Time dividers appear between messages separated by more than 5 minutes. */
const DIVIDER_GAP_MS = 5 * 60 * 1000;
/** Consecutive bubbles from the same side within 2 minutes merge into one group. */
const BUBBLE_GROUP_GAP_MS = 2 * 60 * 1000;

/**
 * The composer appends the recalled local-memory block to the outbound text so
 * the cloud can see it (v2 spec 5.1). It must never render in the bubble, so it
 * is stripped while the transcript is built — the stored/server text is left
 * untouched, and copy/quote actions also stay clean.
 */
const LOCAL_MEMORY_BLOCK_RE = /\n\n【本机相关记忆（已脱敏）】[\s\S]*$/;
function stripLocalMemoryBlock(text: string): string {
  return text.replace(LOCAL_MEMORY_BLOCK_RE, '');
}

export type TranscriptItem =
  | { kind: 'divider'; id: string; time: Date }
  | {
      kind: 'user';
      id: string;
      text: string;
      createdAt: Date;
      isFirstInGroup?: boolean;
      isLastInGroup?: boolean;
      deliveryState?: ChatMessage['deliveryState'];
      attachmentNames?: string[];
      attachmentUris?: string[];
    }
  | {
      kind: 'agent-text';
      id: string;
      text: string;
      createdAt: Date;
      streaming?: boolean;
      isFirstInGroup?: boolean;
      isLastInGroup?: boolean;
    }
  | { kind: 'tool'; id: string; message: ChatMessage; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | {
      kind: 'reasoning';
      id: string;
      reasoning: ReasoningPayload;
      parentMessageId?: string;
      createdAt: Date;
      isFirstInGroup?: boolean;
      isLastInGroup?: boolean;
    }
  | { kind: 'approval'; id: string; approval: ApprovalPayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'browser'; id: string; live: BrowserLivePayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'artifact'; id: string; artifact: ArtifactRef; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'a2ui'; id: string; surfaceId: string; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'plan'; id: string; plan: ParallelPlanState; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'choice'; id: string; choice: ChoiceCardPayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'input'; id: string; input: InputCardPayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'takeover'; id: string; takeover: TakeoverCardPayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'permission'; id: string; permission: PermissionCardPayload; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | { kind: 'workflow'; id: string; workflow: WorkflowRecord; createdAt: Date; isFirstInGroup?: boolean; isLastInGroup?: boolean }
  | {
      kind: 'proactive';
      id: string;
      text: string;
      source?: string;
      dedupTopic?: string;
      createdAt: Date;
      isFirstInGroup?: boolean;
      isLastInGroup?: boolean;
    };

function timeLabel(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Agent-side items share the left rail; user items share the right rail. */
function sideOf(item: TranscriptItem): 'user' | 'agent' | null {
  if (item.kind === 'divider') return null;
  return item.kind === 'user' ? 'user' : 'agent';
}

/** Every item before dividers/grouping has a timestamp. */
type PreDividerItem = Exclude<TranscriptItem, { kind: 'divider' }>;

/**
 * Builds the flat transcript: mock history + live AI SDK messages + time dividers.
 *
 * The chat screen persists the user's line the moment it is sent (so it
 * survives a failed request), which means the same text also appears in the
 * AI SDK's live message list. Live user messages are therefore matched against
 * the persisted ones by content and skipped once their quota is used up — the
 * message renders once, in its persisted position.
 */
export function buildTranscript(
  history: ChatMessage[],
  live: UIMessage[],
  /**
   * Whether the live agent turn is still streaming. Without this the blinking
   * caret stayed on the last assistant bubble forever: every live message was
   * hard-coded as `streaming: true`.
   */
  isStreaming = false,
): TranscriptItem[] {
  const items: PreDividerItem[] = [];

  // Agent replies are persisted with the same id as their live counterpart.
  const seenHistoryIds = new Set<string>();
  const persistedIds = new Set<string>();

  for (const message of history) {
    if (seenHistoryIds.has(message.id)) continue;
    seenHistoryIds.add(message.id);
    persistedIds.add(message.id);
    const createdAt = new Date(message.createdAt);
    switch (message.kind) {
      case 'text':
        if (message.role !== 'user') {
          const cleaned = extractEmotionTag(message.content ?? '').cleaned.trim();
          // Skip blank or emotion-tag-only rows so persisted tool-only turns
          // never render an empty blue glass bubble in the transcript.
          if (!cleaned) break;
          items.push({
            kind: 'agent-text',
            id: message.id,
            text: cleaned,
            createdAt,
          });
          break;
        }
        if (
          !(message.content ?? '').trim() &&
          !(message.attachmentNames && message.attachmentNames.length > 0) &&
          !(message.attachmentUris && message.attachmentUris.length > 0)
        ) {
          break;
        }
        items.push({
          kind: 'user',
          id: message.id,
          text: stripLocalMemoryBlock(message.content ?? '').trim(),
          createdAt,
          attachmentNames: message.attachmentNames,
          attachmentUris: message.attachmentUris,
          deliveryState: message.deliveryState,
        });
        break;
      case 'tool_progress':
        items.push({ kind: 'tool', id: message.id, message, createdAt });
        break;
      case 'reasoning':
        if (message.reasoning) {
          items.push({
            kind: 'reasoning',
            id: message.id,
            reasoning: message.reasoning,
            parentMessageId: message.parentMessageId,
            createdAt,
          });
        }
        break;
      case 'approval_request':
        if (message.approval) items.push({ kind: 'approval', id: message.id, approval: message.approval, createdAt });
        break;
      case 'browser_live':
        if (message.browserLive) items.push({ kind: 'browser', id: message.id, live: message.browserLive, createdAt });
        break;
      case 'artifact_card':
        if (message.artifact) items.push({ kind: 'artifact', id: message.id, artifact: message.artifact, createdAt });
        break;
      case 'a2ui_surface':
        if (message.a2uiSurfaceId) {
          items.push({ kind: 'a2ui', id: message.id, surfaceId: message.a2uiSurfaceId, createdAt });
        }
        break;
      case 'proactive_notice': {
        const noticeText = (message.content ?? '').trim();
        if (!noticeText) break;
        items.push({
          kind: 'proactive',
          id: message.id,
          text: noticeText,
          source: message.proactiveSource,
          dedupTopic: message.proactiveDedupTopic,
          createdAt,
        });
        break;
      }
      case 'parallel_plan':
        if (message.plan) items.push({ kind: 'plan', id: message.id, plan: message.plan, createdAt });
        break;
      case 'choice_card':
        if (message.choice) items.push({ kind: 'choice', id: message.id, choice: message.choice, createdAt });
        break;
      case 'input_card':
        if (message.input) items.push({ kind: 'input', id: message.id, input: message.input, createdAt });
        break;
      case 'takeover_card':
        if (message.takeover) items.push({ kind: 'takeover', id: message.id, takeover: message.takeover, createdAt });
        break;
      case 'permission_card':
        if (message.permission) {
          items.push({ kind: 'permission', id: message.id, permission: message.permission, createdAt });
        }
        break;
      case 'workflow_proposal':
        if (message.workflow) items.push({ kind: 'workflow', id: message.id, workflow: message.workflow, createdAt });
        break;
    }
  }

  for (const message of live) {
    const createdAt = new Date();
    const parts = (message.parts ?? []) as Array<{
      type?: string;
      id?: string;
      text?: string;
      data?: Record<string, unknown>;
    }>;

    // Render live data-reasoning and data-tool-progress parts immediately before the
    // assistant text so reasoning & tool pills show up on the very first SSE frame.
    if (message.role === 'assistant') {
      const liveReasoningMap = new Map<string, ReasoningPayload>();
      const liveReasoningOrder: string[] = [];
      for (let idx = 0; idx < parts.length; idx += 1) {
        const part = parts[idx];
        if (part?.type !== 'data-reasoning') continue;
        const data = (part.data ?? {}) as Record<string, unknown>;
        const reasoningId = String(data.reasoningId || part.id || `${message.id}:reasoning:${idx}`);
        const textChunk = typeof data.text === 'string' ? data.text : '';
        const rawStatus: 'thinking' | 'done' = data.status === 'done' ? 'done' : 'thinking';
        const status: 'thinking' | 'done' =
          rawStatus === 'thinking' && !isStreaming ? 'done' : rawStatus;
        const durationMs =
          typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
            ? data.durationMs
            : undefined;
        if (!liveReasoningMap.has(reasoningId)) {
          liveReasoningOrder.push(reasoningId);
          liveReasoningMap.set(reasoningId, {
            id: reasoningId,
            text: textChunk,
            status,
            ...(durationMs !== undefined ? { durationMs } : {}),
          });
        } else {
          const prev = liveReasoningMap.get(reasoningId)!;
          liveReasoningMap.set(reasoningId, {
            id: reasoningId,
            text: textChunk.length >= prev.text.length ? textChunk : prev.text,
            status: prev.status === 'done' ? 'done' : status,
            ...(durationMs !== undefined
              ? { durationMs }
              : prev.durationMs !== undefined
                ? { durationMs: prev.durationMs }
                : {}),
          });
        }
      }
      for (const reasoningId of liveReasoningOrder) {
        const reasoningMsgId = `rsn-${reasoningId}`;
        if (persistedIds.has(reasoningMsgId)) continue;
        const reasoningPayload = liveReasoningMap.get(reasoningId)!;
        if (reasoningPayload.status === 'done' && !reasoningPayload.text.trim()) continue;
        persistedIds.add(reasoningMsgId);
        items.push({
          kind: 'reasoning',
          id: reasoningMsgId,
          reasoning: reasoningPayload,
          parentMessageId: message.id,
          createdAt,
        });
      }

      const liveToolMap = new Map<
        string,
        { id: string; label: string; status: 'running' | 'done' | 'error' }
      >();
      const liveToolOrder: string[] = [];
      for (let idx = 0; idx < parts.length; idx += 1) {
        const part = parts[idx];
        if (part?.type !== 'data-tool-progress') continue;
        const data = (part.data ?? {}) as Record<string, unknown>;
        const toolName = String(data.toolName ?? data.tool ?? data.name ?? data.label ?? 'tool');
        const callId = String(data.toolCallId || part.id || `${message.id}:${toolName}:${idx}`);
        const label = humanizeToolLabel(String(data.label ?? toolName));
        const rawStatus =
          data.status === 'running' ? 'running' : data.status === 'error' ? 'error' : 'done';
        const status = rawStatus === 'running' && !isStreaming ? ('done' as const) : rawStatus;
        if (!liveToolMap.has(callId)) {
          liveToolOrder.push(callId);
          liveToolMap.set(callId, { id: callId, label, status });
        } else {
          const prev = liveToolMap.get(callId)!;
          liveToolMap.set(callId, {
            id: callId,
            label: label || prev.label,
            status: rawStatus === 'running' && prev.status !== 'running' ? prev.status : status,
          });
        }
      }
      for (const callId of liveToolOrder) {
        const toolMsgId = `tool-${callId}`;
        if (persistedIds.has(toolMsgId)) continue;
        persistedIds.add(toolMsgId);
        const step = liveToolMap.get(callId)!;
        const syntheticToolMessage: ChatMessage = {
          id: toolMsgId,
          threadId: 'main',
          role: 'agent',
          kind: 'tool_progress',
          content: step.label,
          parentMessageId: message.id,
          createdAt: createdAt.toISOString(),
          toolSteps: [step],
        };
        items.push({ kind: 'tool', id: toolMsgId, message: syntheticToolMessage, createdAt });
      }
    }

    const text = parts
      .filter((part) => part.type === 'text' && 'text' in part)
      .map((part) => (part as { text: string }).text)
      .join('');
    if (!text) continue;

    // Primary dedupe: the optimistic bubble, the AI SDK user message and the
    // streamed assistant message share their id with the persisted row now.
    // The text count below only covers older sessions whose ids were minted
    // separately.
    if (persistedIds.has(message.id)) continue;

    if (message.role === 'user') {
      items.push({ kind: 'user', id: message.id, text: stripLocalMemoryBlock(text), createdAt });
      continue;
    }

    const cleaned = extractEmotionTag(text).cleaned.trim();
    if (!cleaned) continue;

    items.push({ kind: 'agent-text', id: message.id, text: cleaned, createdAt, streaming: isStreaming });
  }

  // Tool pills are re-anchored to their turn before dividers are computed: the
  // assistant row is stamped when the request starts while the pill is created
  // when the tool call arrives, so a plain timestamp sort can put the pill
  // below the reply that produced it.
  const ordered = anchorToolItemsToTurn(items);

  const withDividers: TranscriptItem[] = [];
  let lastTime = 0;
  for (const item of ordered) {
    if (lastTime && item.createdAt.getTime() - lastTime > DIVIDER_GAP_MS) {
      withDividers.push({ kind: 'divider', id: `d-${item.id}`, time: item.createdAt });
    }
    lastTime = item.createdAt.getTime();
    withDividers.push(item);
  }

  return withGrouping(
    foldLongToolRuns(reconcileStaleToolRuns(coalesceToolItems(withDividers), isStreaming, live)),
  );
}

/**
 * Moves tool pills above the assistant reply they belong to.
 *
 * `parentMessageId` is written when the pill is created. The reply row may carry
 * an earlier server timestamp (it is stamped when the turn starts), so sorting
 * by `createdAt` alone can place the pill after its own reply. Pills already
 * above their reply are left untouched, and multiple pills of one turn keep
 * their relative order.
 */
function anchorToolItemsToTurn(items: PreDividerItem[]): PreDividerItem[] {
  const replyIndex = new Map<string, number>();
  items.forEach((item, index) => {
    if (item.kind === 'agent-text' && !replyIndex.has(item.id)) {
      replyIndex.set(item.id, index);
    }
  });

  // Only pills that currently sit *after* their reply need moving; the scan
  // below keeps the rest exactly where they are.
  const hoist = new Map<string, number[]>();
  items.forEach((item, index) => {
    const parent =
      item.kind === 'tool'
        ? item.message.parentMessageId
        : item.kind === 'reasoning'
          ? item.parentMessageId
          : undefined;
    if (!parent) return;
    const replyAt = replyIndex.get(parent);
    if (replyAt === undefined || index < replyAt) return;
    const indexes = hoist.get(parent) ?? [];
    indexes.push(index);
    hoist.set(parent, indexes);
  });
  if (hoist.size === 0) return items;

  const hoisted = new Set<number>();
  for (const indexes of hoist.values()) for (const index of indexes) hoisted.add(index);

  const ordered: PreDividerItem[] = [];
  items.forEach((item, index) => {
    if (item.kind === 'agent-text') {
      for (const toolIndex of hoist.get(item.id) ?? []) ordered.push(items[toolIndex]);
    }
    if (hoisted.has(index)) return;
    ordered.push(item);
  });
  return ordered;
}

/**
 * Collapses stale `running` pills to a finished state.
 *
 * A `running` step is only truthful while its turn is still live. The terminal
 * frame can be missed (app backgrounded, stream killed, or a row written by an
 * older build), and the persisted row then renders an orange dot forever. Once
 * the turn can no longer deliver a result, the pill is shown as finished; the
 * database row is rewritten by `syncLiveDataParts` whenever the terminal frame
 * *does* arrive.
 */
function reconcileStaleToolRuns(
  items: TranscriptItem[],
  isStreaming: boolean,
  live: UIMessage[],
): TranscriptItem[] {
  // Only the latest assistant message can still deliver a terminal frame; a
  // `running` pill left behind by an aborted turn must not stay orange just
  // because that stale message is still in the live list.
  const latestAssistant = [...live].reverse().find((message) => message.role === 'assistant');
  const liveAssistantId = isStreaming ? latestAssistant?.id : undefined;

  let changed = false;
  const reconciled = items.map((item) => {
    if (item.kind === 'reasoning') {
      if (item.reasoning.status !== 'thinking') return item;
      if (item.parentMessageId && item.parentMessageId === liveAssistantId) return item;
      changed = true;
      return {
        ...item,
        reasoning: {
          ...item.reasoning,
          status: 'done' as const,
        },
      };
    }
    if (item.kind !== 'tool') return item;
    const steps = item.message.toolSteps ?? [];
    if (!steps.some((step) => step.status === 'running')) return item;
    const parent = item.message.parentMessageId;
    if (parent && parent === liveAssistantId) return item;
    changed = true;
    return {
      ...item,
      message: {
        ...item.message,
        toolSteps: steps.map((step) =>
          step.status === 'running' ? { ...step, status: 'done' as const } : step,
        ),
      },
    };
  });
  return changed ? reconciled : items;
}

/**
 * Collapses runs of identical tool calls into a single pill.
 *
 * The agent retried the same device tool four times in a row and the transcript
 * dutifully drew four "调用手机能力" capsules — the user sees repetition, not
 * information. Consecutive tool items whose labels match are merged into the
 * first one, with the step list concatenated so expanding still shows every
 * attempt and the total count stays honest.
 */
function coalesceToolItems(items: TranscriptItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];

  for (const item of items) {
    const previous = out[out.length - 1];
    // A divider between two identical calls means the run was minutes apart;
    // keeping them separate preserves the timeline.
    if (
      item.kind === 'tool' &&
      previous?.kind === 'tool' &&
      toolLabel(previous.message) === toolLabel(item.message)
    ) {
      const mergedSteps = [...(previous.message.toolSteps ?? []), ...(item.message.toolSteps ?? [])];
      out[out.length - 1] = {
        ...previous,
        // Keep the *first* item's identity so the list key stays stable while
        // the run streams, and merge the steps so expanding shows every attempt.
        // `ToolPill` derives its running/done state from the steps, so the
        // merged list still reports "running" while any attempt is in flight.
        message: { ...previous.message, toolSteps: mergedSteps },
      };
      continue;
    }
    out.push(item);
  }

  return out;
}

/** Beyond this many distinct pills in one uninterrupted run, fold the run. */
const MAX_CONSECUTIVE_TOOL_PILLS = 4;

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

/**
 * Folds a long run of different tool calls into one capsule.
 *
 * Coalescing only merges identical retries; a turn that touches ten different
 * capabilities still painted ten capsules and pushed the answer down. The run
 * becomes one pill whose expanded list keeps every step, while a short run (the
 * common case) is left exactly as it was.
 */
function foldLongToolRuns(items: TranscriptItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  let run: ToolItem[] = [];

  const flush = () => {
    if (run.length === 0) return;
    if (run.length <= MAX_CONSECUTIVE_TOOL_PILLS) {
      out.push(...run);
    } else {
      const first = run[0];
      out.push({
        ...first,
        message: {
          ...first.message,
          content: '多个工具调用',
          toolSteps: run.flatMap((item) => item.message.toolSteps ?? []),
        },
      });
    }
    run = [];
  };

  for (const item of items) {
    if (item.kind === 'tool') {
      run.push(item);
    } else {
      flush();
      out.push(item);
    }
  }
  flush();
  return out;
}

/** The human label a tool pill would render, used as the merge key. */
function toolLabel(message: ChatMessage): string {
  const raw =
    message.content?.trim() ||
    message.toolSteps?.[message.toolSteps.length - 1]?.label ||
    '工具调用';
  const human = humanizeToolLabel(raw);
  // Keep a raw identifier in the key: two different MCP tools can share one
  // family label ("沙盒操作"), and merging them would hide the distinction even
  // in the expanded step list.
  return raw === human ? human : `${human}\u0000${raw}`;
}

/**
 * Marks each bubble with whether it starts/ends a run of same-side bubbles
 * closer than 2 minutes, so corners can collapse inward.
 */
function withGrouping(items: TranscriptItem[]): TranscriptItem[] {
  return items.map((item, index) => {
    if (item.kind === 'divider') return item;

    const side = sideOf(item);
    if (!side) return item;

    const previous = items[index - 1];
    const next = items[index + 1];

    const previousSameSide =
      previous !== undefined &&
      previous.kind !== 'divider' &&
      sideOf(previous) === side &&
      item.createdAt.getTime() - previous.createdAt.getTime() <= BUBBLE_GROUP_GAP_MS;

    const nextSameSide =
      next !== undefined &&
      next.kind !== 'divider' &&
      sideOf(next) === side &&
      next.createdAt.getTime() - item.createdAt.getTime() <= BUBBLE_GROUP_GAP_MS;

    return { ...item, isFirstInGroup: !previousSameSide, isLastInGroup: !nextSameSide };
  });
}

/**
 * Agent content column. No avatar rail: the header orb is the single identity
 * anchor for this 1:1 assistant, so messages gain the full 86% width.
 */
function AgentRow({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.agentRow}>
      <View style={styles.agentBody}>{children}</View>
    </View>
  );
}

/**
 * Pale ice-blue Liquid Glass container for AI replies.
 *
 * Uses a translucent diagonal ice-blue gradient + crisp icy border + subtle top
 * glass specular sheen + whisper-soft cobalt shadow. Runs at 120fps inside
 * virtualized lists without Android `BlurView` scroll jank, while adapting
 * seamlessly to deep oceanic glass in dark mode.
 */
function AgentGlassBubble({
  palette,
  isFirstInGroup = true,
  isLastInGroup = true,
  children,
}: {
  palette: FlatColorScheme;
  isFirstInGroup?: boolean;
  isLastInGroup?: boolean;
  children: React.ReactNode;
}) {
  const cornerStyle = {
    borderTopLeftRadius: isFirstInGroup ? 20 : 6,
    borderTopRightRadius: 20,
    borderBottomLeftRadius: isLastInGroup ? 6 : 6,
    borderBottomRightRadius: 20,
  };

  return (
    <View
      style={[
        styles.glassBubbleShadow,
        cornerStyle,
        { shadowColor: palette.bubbleAgentShadow },
      ]}>
      <LinearGradient
        colors={[palette.bubbleAgentStart, palette.bubbleAgentEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.bubble,
          cornerStyle,
          {
            borderColor: palette.bubbleAgentBorder,
          },
        ]}>
        {/* Top specular bevel highlight to evoke frosted glass thickness. */}
        <View
          pointerEvents="none"
          style={[styles.glassTopSheen, { backgroundColor: palette.bubbleAgentHighlight }]}
        />
        {children}
      </LinearGradient>
    </View>
  );
}

const StreamingText = memo(function StreamingText({
  text,
  palette,
  isFirstInGroup,
  isLastInGroup,
}: {
  text: string;
  palette: FlatColorScheme;
  isFirstInGroup?: boolean;
  isLastInGroup?: boolean;
}) {
  const display = useMemo(
    () =>
      restorePII(text)
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    [text],
  );
  const blocks = useMemo(() => {
    const parts = display
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const active = parts.pop() ?? '';
    return { stable: parts, active };
  }, [display]);

  return (
    <AgentGlassBubble
      palette={palette}
      isFirstInGroup={isFirstInGroup}
      isLastInGroup={isLastInGroup}>
      {blocks.stable.map((block, index) => (
        <View key={index} style={styles.streamParagraph}>
          <MarkdownBody text={block} palette={palette} />
        </View>
      ))}
      <View>
        <MarkdownBody text={repairIncompleteSyntax(blocks.active)} palette={palette} />
        <MotiView
          from={{ opacity: 0.2 }}
          animate={{ opacity: 1 }}
          transition={{ loop: true, type: 'timing', duration: 700 } as never}
          style={[styles.cursor, { backgroundColor: palette.primary }]}
        />
      </View>
    </AgentGlassBubble>
  );
});

const PlainText = memo(function PlainText({
  text,
  palette,
  isFirstInGroup,
  isLastInGroup,
}: {
  text: string;
  palette: FlatColorScheme;
  isFirstInGroup?: boolean;
  isLastInGroup?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speakError, setSpeakError] = useState<string | null>(null);
  const display = restorePII(text);

  return (
    <AgentGlassBubble
      palette={palette}
      isFirstInGroup={isFirstInGroup}
      isLastInGroup={isLastInGroup}>
      <MarkdownBody text={display} palette={palette} />
      {/* Action bar sits inside the bubble so it never shifts the layout when
          it appears; a long reply is exactly when the user wants it. */}
      <View style={[styles.messageActions, { borderTopColor: palette.bubbleAgentDivider }]}>
        <Pressable
          hitSlop={6}
          onPress={() => {
            void Clipboard.setStringAsync(display);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          style={styles.messageAction}>
          {copied ? (
            <Check size={12} color={palette.success} />
          ) : (
            <Copy size={12} color={palette.textSecondary} />
          )}
          <Text style={{ color: copied ? palette.success : palette.textSecondary, fontSize: 11 }}>
            {copied ? '已复制' : '复制'}
          </Text>
        </Pressable>
        <Pressable
          hitSlop={6}
          disabled={speaking}
          onPress={() => {
            // Same backend TTS the voice screen uses. A failure used to be
            // swallowed, so an unconfigured server looked like a dead button;
            // surface the reason on the label instead.
            setSpeaking(true);
            setSpeakError(null);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            void speakBriefing(display)
              .then((result) => {
                if (!result.ok) setSpeakError(result.message);
              })
              .catch((error: unknown) => {
                setSpeakError(error instanceof Error ? error.message : '朗读失败');
              })
              .finally(() => setSpeaking(false));
          }}
          style={styles.messageAction}>
          <Volume2 size={12} color={speaking ? palette.primary : palette.textSecondary} />
          <Text
            style={{
              color: speaking ? palette.primary : palette.textSecondary,
              fontSize: 11,
            }}>
            {speaking ? '朗读中…' : speakError ? '朗读失败' : '朗读'}
          </Text>
        </Pressable>
      </View>
      {speakError ? (
        <Text style={{ color: palette.danger, fontSize: 10.5, marginTop: 2 }} numberOfLines={2}>
          {speakError}
        </Text>
      ) : null}
    </AgentGlassBubble>
  );
});

/** Expanded pills stop at this many rows; the rest stay behind a toggle. */
const MAX_VISIBLE_TOOL_STEPS = 6;

function ReasoningPill({
  reasoning,
  palette,
}: {
  reasoning: ReasoningPayload;
  palette: FlatColorScheme;
}) {
  const isThinking = reasoning.status === 'thinking';
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  useEffect(() => {
    setUserExpanded(null);
  }, [reasoning.id]);

  // Auto-expand live thinking preview; once complete, collapse unless the user
  // manually toggled it open.
  const expanded = userExpanded ?? isThinking;
  const body = restorePII(reasoning.text).trim();
  const durationSec =
    typeof reasoning.durationMs === 'number' && reasoning.durationMs > 0
      ? `${(reasoning.durationMs / 1000).toFixed(1)} 秒`
      : null;

  const headerLabel = isThinking
    ? '正在深度思考…'
    : durationSec
      ? `已深度思考 ${durationSec}`
      : '已深度思考';

  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: palette.surfaceAlt,
          borderColor: palette.border,
          borderRadius: expanded && body ? 16 : FlatRadii.pill,
        },
      ]}>
      <Pressable
        testID={isThinking ? 'reasoning-pill-thinking' : 'reasoning-pill-done'}
        onPress={() => {
          if (!body) return;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setUserExpanded(!expanded);
        }}
        style={styles.pillRow}>
        <Sparkles
          size={13}
          color={isThinking ? palette.primary : palette.textTertiary}
          strokeWidth={2}
        />
        <Text
          style={{
            color: isThinking ? palette.primary : palette.textSecondary,
            fontSize: 12.5,
            fontWeight: isThinking ? '600' : '500',
            flexShrink: 1,
          }}
          numberOfLines={1}>
          {headerLabel}
        </Text>
        {body ? (
          <MotiView
            animate={{ rotate: expanded ? '180deg' : '0deg' }}
            transition={MotionPresets.springSmooth}>
            <ChevronDown size={14} color={palette.textTertiary} />
          </MotiView>
        ) : null}
      </Pressable>
      {expanded && body ? (
        <Text
          selectable
          numberOfLines={isThinking ? 6 : undefined}
          style={{
            color: palette.textTertiary,
            fontSize: 12.5,
            lineHeight: 19,
            paddingTop: 2,
            paddingBottom: 2,
          }}>
          {body}
        </Text>
      ) : null}
    </View>
  );
}

function ToolPill({ message, palette }: { message: ChatMessage; palette: FlatColorScheme }) {
  const [expanded, setExpanded] = useState(false);
  // A long retry run (the agent can log dozens of attempts) must not push the
  // reply off screen just because the user tapped the pill once.
  const [showAllSteps, setShowAllSteps] = useState(false);
  useEffect(() => {
    setExpanded(false);
    setShowAllSteps(false);
  }, [message.id]);
  const steps = message.toolSteps ?? [];
  const running = steps.some((step) => step.status === 'running');
  const failedSteps = steps.filter((step) => step.status === 'error').length;
  const lastStep = steps[steps.length - 1];
  const hiddenSteps = Math.max(0, steps.length - MAX_VISIBLE_TOOL_STEPS);
  const visibleSteps = showAllSteps ? steps : steps.slice(0, MAX_VISIBLE_TOOL_STEPS);

  // Collapsed label priority: an explicit summary, else the step being run,
  // else the count. The old fallback chain still allowed an empty string to
  // reach the Text, and the Text was `flex: 1` inside a `flex-start` row whose
  // width is content-derived — so the label resolved to zero width and the pill
  // rendered as a dot and a chevron with nothing between them.
  const summary = restorePII(
    humanizeToolLabel(
      message.content?.trim() ||
        (lastStep ? lastStep.label : '') ||
        (steps.length > 0 ? `${running ? '正在执行' : '已完成'} ${steps.length} 步` : '工具调用'),
    ),
  );
  // After merging repeated calls the pill can stand for several attempts; show
  // that as a suffix so a collapsed run is not mistaken for a single call.
  const attemptSuffix = steps.length > 1 ? ` · ${steps.length} 次` : '';
  // The status dot is the only signal left when the list is clamped, so a
  // failure must colour it red even after later steps succeeded.
  const statusColor = running
    ? palette.warning
    : failedSteps > 0
      ? palette.danger
      : palette.success;

  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: palette.surfaceAlt,
          borderColor: palette.border,
          // A full 9999 radius turns the capsule into a circle once the step
          // list expands; keep the pill shape only while collapsed.
          borderRadius: expanded ? 16 : FlatRadii.pill,
        },
      ]}>
      <Pressable
        testID={running ? 'tool-pill-running' : 'tool-pill-done'}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          if (expanded) setShowAllSteps(false);
          setExpanded((value) => !value);
        }}
        style={styles.pillRow}>
        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
        <Text
          style={{ color: palette.textSecondary, fontSize: 12.5, flexShrink: 1 }}
          numberOfLines={expanded ? undefined : 1}
          ellipsizeMode="tail">
          {summary}
          {attemptSuffix ? (
            <Text style={{ color: palette.textTertiary, fontSize: 11.5 }}>{attemptSuffix}</Text>
          ) : null}
          {failedSteps > 0 ? (
            <Text style={{ color: palette.danger, fontSize: 11.5 }}>{` · ${failedSteps} 步失败`}</Text>
          ) : null}
        </Text>
        <MotiView animate={{ rotate: expanded ? '180deg' : '0deg' }} transition={MotionPresets.springSmooth}>
          <ChevronDown size={14} color={palette.textTertiary} />
        </MotiView>
      </Pressable>
      {expanded
        ? visibleSteps.map((step) => (
            <View key={step.id} style={styles.stepRow}>
              <Text
                style={{
                  color:
                    step.status === 'done'
                      ? palette.success
                      : step.status === 'error'
                        ? palette.danger
                        : palette.warning,
                  fontSize: 11,
                }}>
                {step.status === 'done' ? '✓' : step.status === 'error' ? '✕' : '◌'}
              </Text>
              <Text style={{ color: palette.textSecondary, fontSize: 12, flex: 1 }} numberOfLines={1}>
                {restorePII(humanizeToolLabel(step.label))}
              </Text>
              {step.durationMs !== undefined ? (
                <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
                  {step.durationMs < 1000
                    ? `${step.durationMs}ms`
                    : `${(step.durationMs / 1000).toFixed(1)}s`}
                </Text>
              ) : null}
            </View>
          ))
        : null}
      {expanded && hiddenSteps > 0 ? (
        <Pressable
          testID="tool-steps-toggle"
          hitSlop={6}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setShowAllSteps((value) => !value);
          }}
          style={styles.stepToggleRow}>
          <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>
            {showAllSteps ? '收起步骤' : `展开其余 ${hiddenSteps} 步`}
            {failedSteps > 0 ? (
              <Text style={{ color: palette.danger }}>{` · ${failedSteps} 步失败`}</Text>
            ) : null}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const APPROVAL_SCOPE_LABELS: Record<'once' | 'task' | 'always', string> = {
  once: '仅此一次',
  task: '本次任务',
  always: '同类自动允许',
};

/**
 * Actions nobody can undo, and that reach another person.
 *
 * Mirrors `services/approvalRisk.ts` on the server, which remains the authority
 * — a crafted request cannot buy a standing grant either way. This copy only
 * drives the visual: border, badge and the verb on the button.
 */
const HIGH_RISK_ACTION_TYPES = new Set(['payment']);
const HIGH_RISK_TOOLS = [
  'device.send_sms',
  'device.place_call',
  'device.reply_notification',
  'device.calendar_delete_event',
];

function isHighRiskApproval(approval: ApprovalPayload): boolean {
  if (approval.riskLevel === 'high') return true;
  if (HIGH_RISK_ACTION_TYPES.has(approval.actionType)) return true;
  const haystack = approval.details
    .map((detail) => `${detail.label} ${detail.value}`)
    .join(' ')
    .toLowerCase();
  return HIGH_RISK_TOOLS.some((tool) => haystack.includes(tool));
}

/**
 * The button has to name the act.
 *
 * "确定" on a card that sends a real SMS to a real person is exactly the wording
 * that makes a mis-tap unrecoverable, so the verb comes from what the card is
 * about.
 */
function approveVerb(approval: ApprovalPayload): string {
  const haystack = `${approval.title} ${approval.serviceName} ${approval.details
    .map((detail) => `${detail.label} ${detail.value}`)
    .join(' ')}`.toLowerCase();
  if (haystack.includes('短信') || haystack.includes('send_sms')) return '确认发送';
  if (haystack.includes('拨号') || haystack.includes('呼叫') || haystack.includes('place_call')) {
    return '确认拨号';
  }
  if (haystack.includes('删除') || haystack.includes('delete_event')) return '确认删除';
  if (haystack.includes('回复') || haystack.includes('reply_notification')) return '确认回复';
  return '确认执行';
}

function ApprovalCard({ approval, palette }: { approval: ApprovalPayload; palette: FlatColorScheme }) {
  const setApprovalStatus = useMuseStore((s) => s.setApprovalStatus);
  const setApprovalScope = useMuseStore((s) => s.setApprovalScope);
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const resolved = approval.status !== 'pending';
  // If a failed network resolve reverted the card back to `pending`, clear the
  // local button lock so the user can retry cleanly.
  useEffect(() => {
    if (approval.status === 'pending' && submitting !== null) {
      setSubmitting(null);
    }
  }, [approval.status, submitting]);
  // Drives the whole visual tiering. The server enforces the same rule, so this
  // is presentation only — it cannot be trusted to be the guard.
  const highRisk = isHighRiskApproval(approval);
  // Approval payloads may contain PII placeholders from the local shield; the
  // user must see the real number/address they are approving.
  const displayTitle = restorePII(approval.title);
  const displayService = restorePII(approval.serviceName);
  const displayDetails = approval.details.map((detail) => ({
    label: restorePII(detail.label),
    value: restorePII(detail.value),
  }));

  function resolve(next: 'approved' | 'rejected') {
    // Optimistic lock: the first tap wins, so a double tap can never fire twice.
    if (submitting || resolved) return;

    setSubmitting(next === 'approved' ? 'approve' : 'reject');
    if (next === 'approved') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    setApprovalStatus(approval.approvalId, next);
  }

  return (
    resolved ? (
      // Collapsed confirmation bar: rendered as a plain View (not a Reanimated
      // layout transition) so virtualized list containers re-measure height
      // immediately without leaving a ~200px blank gap where the full card sat.
      <View
        style={[
          styles.resolvedBar,
          {
            backgroundColor: palette.surface,
            borderColor: approval.status === 'approved' ? palette.success : palette.border,
          },
        ]}>
        {/* A Lottie tick/cross instead of a static icon: approving an
            irreversible action is the one moment where the confirmation should
            feel like it landed. */}
        <ConfirmationMark
          kind={approval.status === 'approved' ? 'success' : 'error'}
          size={22}
          color={
            approval.status === 'approved'
              ? palette.success
              : approval.status === 'expired'
                ? palette.warning
                : palette.danger
          }
        />
        <Text
          numberOfLines={1}
          style={{ color: palette.text, fontSize: 13, fontWeight: '500', flex: 1 }}>
          {displayTitle}
        </Text>
        <Text
          style={{
            color:
              approval.status === 'approved'
                ? palette.success
                : approval.status === 'expired'
                  ? palette.warning
                  : palette.danger,
            fontSize: 12,
            fontWeight: '600',
          }}>
          {approval.status === 'approved'
            ? '已批准'
            : approval.status === 'expired'
              ? '已过期'
              : '已拒绝'}
        </Text>
      </View>
    ) : (
    <View
      testID={highRisk ? 'approval-card-high' : 'approval-card-medium'}
      style={[
        styles.railCard,
        {
          backgroundColor: palette.surface,
          // Amber marks an external communication that needs a human; a neutral
          // hairline is enough for a reversible, in-app change.
          borderColor: highRisk ? palette.warning : palette.border,
        },
      ]}>
      {approval.proactiveOrigin ? (
        <View
          style={[
            styles.tinyTag,
            {
              backgroundColor: palette.primarySoft,
              alignSelf: 'flex-start',
              marginBottom: 6,
            },
          ]}>
          <Text style={{ color: palette.primary, fontSize: 10.5, fontWeight: '700' }}>
            ✨ Muse 主动建议
          </Text>
        </View>
      ) : null}
      <View style={styles.cardHeaderRow}>
        <ShieldAlert size={16} color={highRisk ? palette.warning : palette.textSecondary} />
        <Text style={{ color: palette.text, fontSize: 15, fontWeight: '700', flex: 1 }}>{displayTitle}</Text>
        <View
          style={[
            styles.tinyTag,
            { backgroundColor: highRisk ? palette.warningSoft : palette.surfaceAlt },
          ]}>
          <Text
            style={{
              color: highRisk ? palette.warning : palette.textSecondary,
              fontSize: 10.5,
              fontWeight: '600',
            }}>
            {highRisk ? '高风险' : '需审批'}
          </Text>
        </View>
      </View>
      <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 2 }}>{displayService}</Text>
      {approval.proactiveOrigin && approval.proactiveReason ? (
        <Text
          style={{
            color: palette.textSecondary,
            fontSize: 12,
            lineHeight: 17,
            marginTop: 4,
          }}>
          判断依据：{restorePII(approval.proactiveReason)}
        </Text>
      ) : null}

      {highRisk ? (
        // Says out loud why this one is different, before the details table.
        <View style={[styles.tinyTag, { backgroundColor: palette.warningSoft, alignSelf: 'flex-start', marginTop: 6 }]}>
          <Text style={{ color: palette.warning, fontSize: 11, fontWeight: '600' }}>
            将对外触达他人 · 发出后无法撤回
          </Text>
        </View>
      ) : null}

      <View style={[styles.insetBlock, { backgroundColor: highRisk ? palette.warningSoft : palette.surfaceAlt }]}>
        {/* Full values, never truncated: a phone number cut with an ellipsis is
            exactly the detail the user needs in order to say no. */}
        {displayDetails.map((detail) => (
          <View key={detail.label} style={styles.detailRow}>
            <Text style={{ color: palette.textSecondary, fontSize: 12.5 }}>{detail.label}</Text>
            <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '500', flexShrink: 1 }}>
              {detail.value}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.scopeRow}>
        {highRisk ? (
          // A single, non-interactive pill: there is nothing to choose, and a
          // disabled-looking selector invites tapping.
          <>
            <View
              style={[
                styles.scopePill,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}>
              <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>仅此一次</Text>
            </View>
            <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
              高风险操作不支持"总是允许"
            </Text>
          </>
        ) : (
          <>
            {approval.allowedScopes.map((scope) => {
              const active = scope === approval.selectedScope;
              return (
                <Pressable
                  key={scope}
                  testID={scope === 'always' ? 'approval-scope-always' : `approval-scope-${scope}`}
                  onPress={() => {
                    if (scope === approval.selectedScope) return;
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setApprovalScope(approval.approvalId, scope);
                  }}
                  style={[
                    styles.scopePill,
                    {
                      backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                      borderColor: active ? palette.primary : palette.border,
                    },
                  ]}>
                  <Text style={{ color: active ? palette.primary : palette.textSecondary, fontSize: 11.5 }}>
                    {APPROVAL_SCOPE_LABELS[scope]}
                  </Text>
                </Pressable>
              );
            })}
          </>
        )}
      </View>
      <View style={styles.actionRow}>
            <Pressable
              disabled={submitting !== null}
              onPress={() => resolve('rejected')}
              style={[
                styles.rejectButton,
                { backgroundColor: palette.surfaceAlt, opacity: submitting ? 0.6 : 1 },
              ]}>
              <X size={14} color={palette.textSecondary} />
              <Text style={{ color: palette.textSecondary, fontSize: 13, fontWeight: '600' }}>
                {submitting === 'reject' ? '处理中…' : '拒绝'}
              </Text>
            </Pressable>
            <Pressable
              testID="approval-confirm-once"
              disabled={submitting !== null}
              onPress={() => resolve('approved')}
              style={[
                styles.approveButton,
                { backgroundColor: highRisk ? palette.warning : palette.primary, opacity: submitting ? 0.7 : 1 },
              ]}>
              {submitting === 'approve' ? (
                <MotiView
                  from={{ rotate: '0deg' }}
                  animate={{ rotate: '360deg' }}
                  transition={{ loop: true, type: 'timing', duration: 700 } as never}
                  style={[styles.spinner, { borderColor: palette.bubbleUserText }]}
                />
              ) : (
                <Check size={14} color={palette.bubbleUserText} />
              )}
              <Text style={{ color: palette.bubbleUserText, fontSize: 13, fontWeight: '700' }}>
                {submitting === 'approve'
                  ? '执行中…'
                  : highRisk
                    ? approveVerb(approval)
                    : '批准执行'}
              </Text>
            </Pressable>
          </View>
    </View>
    )
  );
}

function BrowserCard({ live, palette }: { live: BrowserLivePayload; palette: FlatColorScheme }) {
  return (
    <View style={[styles.railCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.cardHeaderRow}>
        <View style={styles.domainRow}>
          <Globe size={14} color={palette.primary} />
          <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }}>{live.domain}</Text>
        </View>
        <View style={styles.liveTag}>
          <View style={[styles.liveDot, { backgroundColor: palette.success }]} />
          <Text style={{ color: palette.success, fontSize: 10.5, fontWeight: '700' }}>LIVE</Text>
        </View>
      </View>
      <Text style={{ color: palette.textSecondary, fontSize: 12.5, marginTop: 8 }}>{live.stepCaption}</Text>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push({ pathname: '/browser-takeover', params: { url: live.url } } as never);
        }}
        style={[styles.takeover, { backgroundColor: palette.primarySoft, borderColor: palette.primary }]}>
        <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>接管操作</Text>
        <ExternalLink size={12} color={palette.primary} />
      </Pressable>
    </View>
  );
}

function ArtifactCard({ artifact, palette }: { artifact: ArtifactRef; palette: FlatColorScheme }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push({ pathname: '/artifact/[id]', params: { id: artifact.id } } as never);
      }}
      style={[styles.railCard, styles.artifactRow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={[styles.artifactIcon, { backgroundColor: palette.primarySoft }]}>
        <LayoutDashboard size={17} color={palette.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }}>{restorePII(artifact.title)}</Text>
        <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
          {restorePII(artifact.summary)}
        </Text>
      </View>
      <View style={[styles.openTag, { backgroundColor: palette.primarySoft }]}>
        <Text style={{ color: palette.primary, fontSize: 11.5, fontWeight: '600' }}>打开</Text>
      </View>
    </Pressable>
  );
}

export const TimeDivider = memo(function TimeDivider({ time, palette }: { time: Date; palette: FlatColorScheme }) {
  return (
    <View style={styles.dividerWrap}>
      <Text style={{ color: palette.textTertiary, fontSize: 11 }}>{timeLabel(time)}</Text>
    </View>
  );
});

export type TranscriptActions = {
  /** Copies the message text to the system clipboard. */
  onCopy: (text: string) => void;
  /** Quotes this message back into the composer. */
  onQuote?: (item: { id: string; role: 'user' | 'agent'; text: string }) => void;
  /** Removes the message from the thread. */
  onDelete?: (id: string) => void;
};

/**
 * Long-press target for a bubble.
 *
 * Previously this wrapped the bubble in `@react-native-menu/menu`, which raises
 * Android's own anchored popover — a platform-styled floating card with
 * framework icons that looked foreign next to the custom chat surface. Long
 * press now opens the app's own bottom sheet (see MessageActionSheet), which
 * shares the surface tokens and can style the destructive row.
 */
function MessageMenu({
  item,
  actions,
  children,
  style,
}: {
  item: { id: string; role: 'user' | 'agent'; text: string };
  actions?: TranscriptActions;
  children: React.ReactNode;
  /** StyleProp: the user bubble passes an array of conditional styles. */
  style?: StyleProp<ViewStyle>;
}) {
  const messageActions = useMessageActions();

  if (!actions || !messageActions) {
    return <View style={style}>{children}</View>;
  }

  return (
    <Pressable
      style={style}
      onLongPress={() =>
        messageActions.open({
          messageId: item.id,
          role: item.role,
          text: item.text,
          canQuote: Boolean(actions.onQuote),
          canDelete: Boolean(actions.onDelete),
        })
      }
      // Long-press must not swallow taps meant for links inside the bubble.
      delayLongPress={320}>
      {children}
    </Pressable>
  );
}

function ProactiveBubble({
  text,
  source,
  dedupTopic,
  palette,
}: {
  text: string;
  source?: string;
  dedupTopic?: string;
  palette: FlatColorScheme;
}) {
  const [feedback, setFeedback] = useState<'helpful' | 'mute_type' | null>(null);

  function sendFeedback(action: 'helpful' | 'mute_type') {
    if (feedback) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setFeedback(action);
    useProactiveStore.getState().recordFeedback(dedupTopic ?? source ?? 'unknown', action);
    void apiFetch('/v1/proactive/feedback', {
      method: 'POST',
      body: { action, eventType: source, dedupTopic, body: text },
      timeoutMs: 8_000,
    }).catch(() => undefined);
    showToast(action === 'helpful' ? '已记住：这类提醒对你有帮助' : '已调低此类主动提醒频率');
  }

  return (
    <AgentRow>
      <Text style={{ color: palette.primary, fontSize: 10.5, fontWeight: '700', marginBottom: 4 }}>
        ✨ 主动提醒{source ? ` · ${source}` : ''}
      </Text>
      <AgentGlassBubble palette={palette}>
        <Text
          style={{
            color: palette.bubbleAgentText,
            fontSize: 15.5,
            lineHeight: 23.5,
            includeFontPadding: false,
          }}>
          {restorePII(text)}
        </Text>
      </AgentGlassBubble>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
        {feedback ? (
          <Text style={{ color: palette.textTertiary, fontSize: 11.5 }}>
            {feedback === 'helpful' ? '已记录偏好 · 保持此类提醒' : '已记住 · 后续减少打扰'}
          </Text>
        ) : (
          <>
            <Pressable
              hitSlop={6}
              onPress={() => sendFeedback('helpful')}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: palette.surfaceAlt,
              }}>
              <Text style={{ color: palette.textSecondary, fontSize: 11.5, fontWeight: '500' }}>
                有用
              </Text>
            </Pressable>
            <Pressable
              hitSlop={6}
              onPress={() => sendFeedback('mute_type')}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: palette.surfaceAlt,
              }}>
              <Text style={{ color: palette.textTertiary, fontSize: 11.5, fontWeight: '500' }}>
                少提醒这类
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </AgentRow>
  );
}

function toolStepsEqual(
  a: ChatMessage['toolSteps'],
  b: ChatMessage['toolSteps'],
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].id !== b[i].id ||
      a[i].status !== b[i].status ||
      a[i].label !== b[i].label ||
      a[i].durationMs !== b[i].durationMs
    ) {
      return false;
    }
  }
  return true;
}

function areTranscriptRowPropsEqual(
  prev: { item: TranscriptItem; palette: FlatColorScheme; actions?: TranscriptActions },
  next: { item: TranscriptItem; palette: FlatColorScheme; actions?: TranscriptActions },
): boolean {
  if (prev.palette !== next.palette || prev.actions !== next.actions) return false;
  const a = prev.item;
  const b = next.item;
  if (a.kind !== b.kind || a.id !== b.id) return false;
  switch (a.kind) {
    case 'divider':
      return b.kind === 'divider' && a.time.getTime() === b.time.getTime();
    case 'user':
      return (
        b.kind === 'user' &&
        a.text === b.text &&
        a.deliveryState === b.deliveryState &&
        a.isFirstInGroup === b.isFirstInGroup &&
        a.isLastInGroup === b.isLastInGroup &&
        equalAttachmentValues(a.attachmentNames, b.attachmentNames) &&
        equalAttachmentValues(a.attachmentUris, b.attachmentUris)
      );
    case 'agent-text':
      return (
        b.kind === 'agent-text' &&
        a.text === b.text &&
        a.streaming === b.streaming &&
        a.isFirstInGroup === b.isFirstInGroup &&
        a.isLastInGroup === b.isLastInGroup
      );
    case 'tool':
      return (
        b.kind === 'tool' &&
        a.message.content === b.message.content &&
        toolStepsEqual(a.message.toolSteps, b.message.toolSteps)
      );
    case 'reasoning':
      return (
        b.kind === 'reasoning' &&
        a.reasoning.id === b.reasoning.id &&
        a.reasoning.status === b.reasoning.status &&
        a.reasoning.text === b.reasoning.text &&
        a.reasoning.durationMs === b.reasoning.durationMs
      );
    case 'proactive':
      return (
        b.kind === 'proactive' &&
        a.text === b.text &&
        a.source === b.source &&
        a.dedupTopic === b.dedupTopic &&
        a.isFirstInGroup === b.isFirstInGroup &&
        a.isLastInGroup === b.isLastInGroup
      );
    case 'approval':
      return b.kind === 'approval' && a.approval === b.approval;
    case 'choice':
      return b.kind === 'choice' && a.choice === b.choice;
    case 'input':
      return b.kind === 'input' && a.input === b.input;
    case 'takeover':
      return b.kind === 'takeover' && a.takeover === b.takeover;
    case 'permission':
      return b.kind === 'permission' && a.permission === b.permission;
    case 'plan':
      return b.kind === 'plan' && a.plan === b.plan;
    case 'workflow':
      return b.kind === 'workflow' && a.workflow === b.workflow;
    case 'artifact':
      return b.kind === 'artifact' && a.artifact === b.artifact;
    case 'browser':
      return b.kind === 'browser' && a.live === b.live;
    case 'a2ui':
      return b.kind === 'a2ui' && a.surfaceId === b.surfaceId;
  }
}

/**
 * Slim placeholder for an actionable card whose full UI floats above the
 * composer (see PendingActionCards). The full card in the message flow got
 * buried under the keyboard the moment the user typed a free-text reply.
 */
function PendingHint({ palette, label }: { palette: FlatColorScheme; label: string }) {
  return (
    <View style={[styles.pendingHint, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
      <MousePointerClick size={13} color={palette.primary} />
      <Text style={{ color: palette.textSecondary, fontSize: 12.5 }}>
        {label}待处理 · 在输入框上方卡片中操作
      </Text>
    </View>
  );
}

export const TranscriptRow = memo(function TranscriptRow({
  item,
  palette,
  actions,
}: {
  item: TranscriptItem;
  palette: FlatColorScheme;
  actions?: TranscriptActions;
}) {
  if (item.kind === 'divider') return <TimeDivider time={item.time} palette={palette} />;

  if (item.kind === 'user') {
    return (
      <View style={[styles.userRow, item.isFirstInGroup && styles.userRowFirst]}>
        <MessageMenu
          item={{ id: item.id, role: 'user', text: restorePII(item.text) }}
          actions={actions}
          style={[
            styles.userBubble,
            { backgroundColor: palette.bubbleUser },
            item.isFirstInGroup === false && { borderTopRightRadius: 6 },
          ]}>
          <Text style={{ color: palette.bubbleUserText, fontSize: 15.5, lineHeight: 23.5, includeFontPadding: false }}>{restorePII(item.text)}</Text>
          {/* Images render as a grid; other files stay as chips. A single photo
              should reach the agent and the user's own memory of the turn as
              the image it was, not as a filename. */}
          {item.attachmentUris && item.attachmentUris.length > 0 ? (
            <View style={styles.imageGrid}>
              {/* Rendered inline rather than tappable: `/artifact/[id]` does not
                  accept an image payload, and a dead tap target is worse than a
                  plain grid. */}
              {item.attachmentUris.map((uri) => (
                <ChatAttachmentImage key={uri} uri={uri} style={styles.gridImage}
                  foreground={palette.text} background={palette.surfaceAlt} />
              ))}
            </View>
          ) : null}
          {item.attachmentNames && item.attachmentNames.length > 0 ? (
            <View style={styles.attachChipRow}>
              {item.attachmentNames.map((name) => (
                <View key={name} style={styles.attachChip}>
                  <FileText size={11} color="rgba(255,255,255,0.9)" />
                  <Text numberOfLines={1} style={[styles.attachChipText, { color: palette.bubbleUserText }]}>
                    {name}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </MessageMenu>
        {item.deliveryState === 'queued' ? (
          <Text style={{ color: palette.textTertiary, fontSize: 10.5, marginTop: 3 }}>已排队</Text>
        ) : null}
      </View>
    );
  }

  if (item.kind === 'proactive') {
    return (
      <ProactiveBubble
        text={item.text}
        source={item.source}
        dedupTopic={item.dedupTopic}
        palette={palette}
      />
    );
  }

  return (
    <AgentRow>
      {item.kind === 'agent-text' ? (
        <MessageMenu
          item={{ id: item.id, role: 'agent', text: restorePII(item.text) }}
          actions={actions}>
          {item.streaming ? (
            <StreamingText
              text={item.text}
              palette={palette}
              isFirstInGroup={item.isFirstInGroup}
              isLastInGroup={item.isLastInGroup}
            />
          ) : (
            <PlainText
              text={item.text}
              palette={palette}
              isFirstInGroup={item.isFirstInGroup}
              isLastInGroup={item.isLastInGroup}
            />
          )}
        </MessageMenu>
      ) : item.kind === 'tool' ? (
        <ToolPill message={item.message} palette={palette} />
      ) : item.kind === 'reasoning' ? (
        <ReasoningPill reasoning={item.reasoning} palette={palette} />
      ) : item.kind === 'approval' ? (
        <ApprovalCard approval={item.approval} palette={palette} />
      ) : item.kind === 'browser' ? (
        <BrowserCard live={item.live} palette={palette} />
      ) : item.kind === 'a2ui' ? (
        <A2UISurfaceRenderer surfaceId={item.surfaceId} />
      ) : item.kind === 'choice' ? (
        item.choice.status === 'pending' || item.choice.status === 'submitting' ? (
          <PendingHint palette={palette} label="选择" />
        ) : (
          <ChoiceCard
            card={item.choice}
            onChoose={(option) => resolveChoiceCard(item.id, item.choice, [option])}
            onFreeText={() => focusComposerForChoice(item.id, item.choice)}
          />
        )
      ) : item.kind === 'input' ? (
        item.input.status === 'pending' || item.input.status === 'submitting' ? (
          <PendingHint palette={palette} label="请填写" />
        ) : (
          <InputCard
            card={item.input}
            onSubmit={(values, summary) =>
              void submitInputCard({ messageId: item.id, card: item.input, values, summary })
            }
            onSkip={() => skipInputCard(item.id, item.input)}
          />
        )
      ) : item.kind === 'takeover' ? (
        item.takeover.status === 'pending' || item.takeover.status === 'submitting' ? (
          <PendingHint palette={palette} label="接管" />
        ) : (
          <TakeoverCard
            card={item.takeover}
            onResumed={() => void resolveTakeoverCard({ messageId: item.id, card: item.takeover, resumed: true })}
            onCancelled={() => void resolveTakeoverCard({ messageId: item.id, card: item.takeover, resumed: false })}
          />
        )
      ) : item.kind === 'permission' ? (
        item.permission.status === 'pending' ? (
          <PendingHint palette={palette} label="授权" />
        ) : (
          <PermissionCard messageId={item.id} payload={item.permission} />
        )
      ) : item.kind === 'plan' ? (
        <ParallelPlanCard plan={item.plan} />
      ) : item.kind === 'workflow' ? (
        <WorkflowProposalCard workflow={item.workflow} />
      ) : item.kind === 'artifact' ? (
        <ArtifactCard artifact={item.artifact} palette={palette} />
      ) : null}
    </AgentRow>
  );
}, areTranscriptRowPropsEqual);

const styles = StyleSheet.create({
  agentRow: { marginBottom: 6, paddingHorizontal: 20, alignItems: 'flex-start' },
  agentBody: { width: RAIL_WIDTH, gap: 6 },
  userRow: { alignItems: 'flex-end', marginBottom: 4, paddingLeft: 20, paddingRight: 20 },
  userRowFirst: { marginTop: 10 },
  userBubble: {
    maxWidth: USER_WIDTH,
    borderRadius: FlatRadii.bubble,
    borderBottomRightRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  glassBubbleShadow: {
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 14,
    // Keep elevation off on Android: Android renders grey outline shadows behind
    // translucent surfaces; the crisp icy border + top sheen provide depth cleanly.
    elevation: 0,
  },
  bubble: {
    borderRadius: 20,
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 11,
    overflow: 'hidden',
  },
  glassTopSheen: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    height: 1,
    opacity: 0.9,
  },
  bodyText: { fontSize: 15.5, lineHeight: 23.5, includeFontPadding: false, marginBottom: 2 },
  streamParagraph: { marginBottom: 4 },
  cursor: { width: 7, height: 14, borderRadius: 2, marginTop: 2 },
  // Radius is set per-state at the call site (pill when collapsed, rounded
  // rectangle once the step list is open).
  pill: { alignSelf: 'flex-start', borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8 },
  pendingHint: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  stepToggleRow: { alignSelf: 'flex-start', marginTop: 7, paddingVertical: 1 },
  railCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 14 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  tinyTag: { borderRadius: FlatRadii.pill, paddingHorizontal: 7, paddingVertical: 2 },
  insetBlock: { borderRadius: 11, padding: 10, marginTop: 10, gap: 6 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between' },
  scopeRow: { flexDirection: 'row', gap: 5, marginTop: 10, flexWrap: 'wrap' },
  scopePill: { borderRadius: FlatRadii.pill, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 9, paddingVertical: 4 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  rejectButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 11, paddingVertical: 10 },
  approveButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 11, paddingVertical: 10 },
  spinner: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5, borderTopColor: 'transparent' },
  domainRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  liveTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  liveDot: { width: 5, height: 5, borderRadius: 3 },
  takeover: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: FlatRadii.pill, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 11, paddingVertical: 5, marginTop: 10 },
  artifactRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  artifactIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  openTag: { borderRadius: FlatRadii.pill, paddingHorizontal: 11, paddingVertical: 5 },
  resolvedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  attachChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  messageActions: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 8,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  messageAction: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  imageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  // Two-up grid: readable at transcript width without a separate viewer for
  // every screenshot.
  gridImage: { width: 132, height: 132, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.15)' },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 9999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: 'rgba(255,255,255,0.18)',
    maxWidth: 180,
  },
  attachChipText: { fontSize: 11, flexShrink: 1 },
  dividerWrap: { alignItems: 'center', marginVertical: 12 },
});
