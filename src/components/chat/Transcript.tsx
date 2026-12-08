import type { UIMessage } from 'ai';
import { Check, ChevronDown, ExternalLink, Globe, LayoutDashboard, X } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useMuseStore } from '@/src/store/useMuseStore';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';
import type { ApprovalPayload, ArtifactRef, BrowserLivePayload, ChatMessage } from '@/src/types/muse';
import { repairIncompleteSyntax } from '@/src/services/streamBlocks';



const RAIL_WIDTH = '86%' as const;
const USER_WIDTH = '74%' as const;
const GROUP_GAP_MS = 5 * 60 * 1000;

export type TranscriptItem =
  | { kind: 'divider'; id: string; time: Date }
  | { kind: 'user'; id: string; text: string; createdAt: Date }
  | { kind: 'agent-text'; id: string; text: string; createdAt: Date; streaming?: boolean }
  | { kind: 'tool'; id: string; message: ChatMessage; createdAt: Date }
  | { kind: 'approval'; id: string; approval: ApprovalPayload; createdAt: Date }
  | { kind: 'browser'; id: string; live: BrowserLivePayload; createdAt: Date }
  | { kind: 'artifact'; id: string; artifact: ArtifactRef; createdAt: Date }
  | { kind: 'proactive'; id: string; text: string; source?: string; createdAt: Date };

function timeLabel(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Builds the flat transcript: mock history + live AI SDK messages + time dividers. */
export function buildTranscript(history: ChatMessage[], live: UIMessage[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];

  for (const message of history) {
    const createdAt = new Date(message.createdAt);
    switch (message.kind) {
      case 'text':
        items.push(
          message.role === 'user'
            ? { kind: 'user', id: message.id, text: message.content ?? '', createdAt }
            : { kind: 'agent-text', id: message.id, text: message.content ?? '', createdAt },
        );
        break;
      case 'tool_progress':
        items.push({ kind: 'tool', id: message.id, message, createdAt });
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
      case 'proactive_notice':
        items.push({
          kind: 'proactive',
          id: message.id,
          text: message.content ?? '',
          source: message.proactiveSource,
          createdAt,
        });
        break;
    }
  }

  for (const message of live) {
    const createdAt = new Date();
    const text = (message.parts ?? [])
      .filter((part) => part.type === 'text' && 'text' in part)
      .map((part) => (part as { text: string }).text)
      .join('');
    if (!text) continue;
    items.push(
      message.role === 'user'
        ? { kind: 'user', id: message.id, text, createdAt }
        : { kind: 'agent-text', id: message.id, text, createdAt, streaming: true },
    );
  }

  const withDividers: TranscriptItem[] = [];
  let lastTime = 0;
  for (const item of items) {
    if (item.kind === 'divider') {
      withDividers.push(item);
      continue;
    }
    if (lastTime && item.createdAt.getTime() - lastTime > GROUP_GAP_MS) {
      withDividers.push({ kind: 'divider', id: `d-${item.id}`, time: item.createdAt });
    }
    lastTime = item.createdAt.getTime();
    withDividers.push(item);
  }

  return withDividers;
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

const StreamingText = memo(function StreamingText({ text, palette }: { text: string; palette: FlatColorScheme }) {
  const blocks = useMemo(() => {
    const parts = text.split('\n\n');
    const active = parts.pop() ?? '';
    return { stable: parts, active };
  }, [text]);

  return (
    <View style={[styles.bubble, { backgroundColor: palette.bubbleAgent }]}>
      {blocks.stable.map((block, index) => (
        <Text key={index} style={[styles.bodyText, { color: palette.bubbleAgentText }]}>
          {block}
        </Text>
      ))}
      <View>
        <Text style={[styles.bodyText, { color: palette.bubbleAgentText }]}>
          {repairIncompleteSyntax(blocks.active)}
        </Text>
        <MotiView
          from={{ opacity: 0.2 }}
          animate={{ opacity: 1 }}
          transition={{ loop: true, type: 'timing', duration: 700 } as never}
          style={[styles.cursor, { backgroundColor: palette.primary }]}
        />
      </View>
    </View>
  );
});

const PlainText = memo(function PlainText({ text, palette }: { text: string; palette: FlatColorScheme }) {
  return (
    <View style={[styles.bubble, { backgroundColor: palette.bubbleAgent }]}>
      <Text style={[styles.bodyText, { color: palette.bubbleAgentText }]}>{text}</Text>
    </View>
  );
});

function ToolPill({ message, palette }: { message: ChatMessage; palette: FlatColorScheme }) {
  const [expanded, setExpanded] = useState(false);
  const steps = message.toolSteps ?? [];
  const running = steps.some((step) => step.status === 'running');

  return (
    <Pressable
      onPress={() => setExpanded((value) => !value)}
      style={[styles.pill, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
      <View style={styles.pillRow}>
        <View style={[styles.statusDot, { backgroundColor: running ? palette.warning : palette.success }]} />
        <Text style={{ color: palette.textSecondary, fontSize: 12.5, flex: 1 }}>{message.content}</Text>
        <MotiView animate={{ rotate: expanded ? '180deg' : '0deg' }} transition={MotionPresets.springSmooth}>
          <ChevronDown size={14} color={palette.textTertiary} />
        </MotiView>
      </View>
      {expanded
        ? steps.map((step) => (
            <View key={step.id} style={styles.stepRow}>
              <Text style={{ color: step.status === 'done' ? palette.success : palette.warning, fontSize: 11 }}>
                {step.status === 'done' ? '✓' : '◌'}
              </Text>
              <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{step.label}</Text>
            </View>
          ))
        : null}
    </Pressable>
  );
}

function ApprovalCard({ approval, palette }: { approval: ApprovalPayload; palette: FlatColorScheme }) {
  const setApprovalStatus = useMuseStore((s) => s.setApprovalStatus);
  const resolved = approval.status !== 'pending';

  return (
    <View style={[styles.railCard, { backgroundColor: palette.surface, borderColor: palette.warning }]}>
      <View style={styles.cardHeaderRow}>
        <Text style={{ color: palette.text, fontSize: 15, fontWeight: '700', flex: 1 }}>{approval.title}</Text>
        <View style={[styles.tinyTag, { backgroundColor: palette.warningSoft }]}>
          <Text style={{ color: '#B26B00', fontSize: 10.5, fontWeight: '600' }}>需审批</Text>
        </View>
      </View>
      <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 2 }}>{approval.serviceName}</Text>

      <View style={[styles.insetBlock, { backgroundColor: palette.surfaceAlt }]}>
        {approval.details.map((detail) => (
          <View key={detail.label} style={styles.detailRow}>
            <Text style={{ color: palette.textSecondary, fontSize: 12.5 }}>{detail.label}</Text>
            <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '500' }}>{detail.value}</Text>
          </View>
        ))}
      </View>

      {!resolved ? (
        <>
          <View style={styles.scopeRow}>
            {approval.allowedScopes.map((scope) => {
              const active = scope === approval.selectedScope;
              return (
                <View
                  key={scope}
                  style={[
                    styles.scopePill,
                    {
                      backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                      borderColor: active ? palette.primary : palette.border,
                    },
                  ]}>
                  <Text style={{ color: active ? palette.primary : palette.textSecondary, fontSize: 11.5 }}>
                    {scope === 'once' ? '仅此一次' : scope === 'task' ? '本次任务' : '同类自动允许'}
                  </Text>
                </View>
              );
            })}
          </View>
          <View style={styles.actionRow}>
            <Pressable
              onPress={() => setApprovalStatus(approval.approvalId, 'rejected')}
              style={[styles.rejectButton, { backgroundColor: palette.surfaceAlt }]}>
              <X size={14} color={palette.textSecondary} />
              <Text style={{ color: palette.textSecondary, fontSize: 13, fontWeight: '600' }}>拒绝</Text>
            </Pressable>
            <Pressable
              onPress={() => setApprovalStatus(approval.approvalId, 'approved')}
              style={[styles.approveButton, { backgroundColor: palette.primary }]}>
              <Check size={14} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>批准执行</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <Text
          style={{
            color: approval.status === 'approved' ? palette.success : palette.danger,
            fontSize: 12.5,
            fontWeight: '600',
            marginTop: 10,
          }}>
          {approval.status === 'approved' ? '✓ 已批准' : '✕ 已拒绝'}
        </Text>
      )}
    </View>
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
        style={[styles.takeover, { backgroundColor: palette.primarySoft, borderColor: palette.primary }]}>
        <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>接管操作</Text>
        <ExternalLink size={12} color={palette.primary} />
      </Pressable>
    </View>
  );
}

function ArtifactCard({ artifact, palette }: { artifact: ArtifactRef; palette: FlatColorScheme }) {
  return (
    <View style={[styles.railCard, styles.artifactRow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={[styles.artifactIcon, { backgroundColor: palette.primarySoft }]}>
        <LayoutDashboard size={17} color={palette.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }}>{artifact.title}</Text>
        <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
          {artifact.summary}
        </Text>
      </View>
      <View style={[styles.openTag, { backgroundColor: palette.primarySoft }]}>
        <Text style={{ color: palette.primary, fontSize: 11.5, fontWeight: '600' }}>打开</Text>
      </View>
    </View>
  );
}

export const TimeDivider = memo(function TimeDivider({ time, palette }: { time: Date; palette: FlatColorScheme }) {
  return (
    <View style={styles.dividerWrap}>
      <Text style={{ color: palette.textTertiary, fontSize: 11 }}>{timeLabel(time)}</Text>
    </View>
  );
});

export function TranscriptRow({ item, palette }: { item: TranscriptItem; palette: FlatColorScheme }) {
  if (item.kind === 'divider') return <TimeDivider time={item.time} palette={palette} />;

  if (item.kind === 'user') {
    return (
      <View style={styles.userRow}>
        <View style={[styles.userBubble, { backgroundColor: palette.bubbleUser }]}>
          <Text style={{ color: palette.bubbleUserText, fontSize: 15, lineHeight: 21 }}>{item.text}</Text>
        </View>
      </View>
    );
  }

  if (item.kind === 'proactive') {
    return (
      <AgentRow>
        <Text style={{ color: palette.primary, fontSize: 10.5, fontWeight: '700', marginBottom: 4 }}>
          ✨ 主动提醒
        </Text>
        <View style={[styles.bubble, { backgroundColor: palette.bubbleAgent }]}>
          <Text style={{ color: palette.bubbleAgentText, fontSize: 15, lineHeight: 21 }}>{item.text}</Text>
        </View>
      </AgentRow>
    );
  }

  return (
    <AgentRow>
      {item.kind === 'agent-text' ? (
        item.streaming ? (
          <StreamingText text={item.text} palette={palette} />
        ) : (
          <PlainText text={item.text} palette={palette} />
        )
      ) : item.kind === 'tool' ? (
        <ToolPill message={item.message} palette={palette} />
      ) : item.kind === 'approval' ? (
        <ApprovalCard approval={item.approval} palette={palette} />
      ) : item.kind === 'browser' ? (
        <BrowserCard live={item.live} palette={palette} />
      ) : (
        <ArtifactCard artifact={item.artifact} palette={palette} />
      )}
    </AgentRow>
  );
}

const styles = StyleSheet.create({
  agentRow: { marginBottom: 6, paddingHorizontal: 20, alignItems: 'flex-start' },
  agentBody: { width: RAIL_WIDTH, gap: 6 },
  userRow: { alignItems: 'flex-end', marginBottom: 10, paddingLeft: 20, paddingRight: 20 },
  userBubble: { maxWidth: USER_WIDTH, borderRadius: FlatRadii.bubble, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10 },
  bubble: { borderRadius: FlatRadii.bubble, borderTopLeftRadius: 6, paddingHorizontal: 14, paddingVertical: 10 },
  bodyText: { fontSize: 15, lineHeight: 21, marginBottom: 2 },
  cursor: { width: 7, height: 14, borderRadius: 2, marginTop: 2 },
  pill: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: FlatRadii.pill, paddingHorizontal: 12, paddingVertical: 8 },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  railCard: { borderWidth: 1, borderRadius: 16, padding: 13 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  tinyTag: { borderRadius: FlatRadii.pill, paddingHorizontal: 7, paddingVertical: 2 },
  insetBlock: { borderRadius: 11, padding: 10, marginTop: 10, gap: 6 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between' },
  scopeRow: { flexDirection: 'row', gap: 5, marginTop: 10 },
  scopePill: { borderRadius: FlatRadii.pill, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 4 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  rejectButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 11, paddingVertical: 10 },
  approveButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 11, paddingVertical: 10 },
  domainRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  liveDot: { width: 5, height: 5, borderRadius: 3 },
  takeover: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: FlatRadii.pill, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 5, marginTop: 10 },
  artifactRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  artifactIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  openTag: { borderRadius: FlatRadii.pill, paddingHorizontal: 11, paddingVertical: 5 },
  dividerWrap: { alignItems: 'center', marginVertical: 12 },
});
