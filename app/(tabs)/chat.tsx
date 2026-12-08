import { FlashList } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowUp, Check, ChevronDown, ExternalLink, Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { MuseHeader } from '@/src/components/MuseHeader';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors, Palette, Radius, Spacing, Typography } from '@/src/theme/tokens';
import type { ChatMessage } from '@/src/types/muse';

function TextBubble({ message, palette }: { message: ChatMessage; palette: Palette }) {
  const isUser = message.role === 'user';
  return (
    <View
      style={[
        styles.bubble,
        isUser
          ? { backgroundColor: palette.bubbleUserBg, alignSelf: 'flex-end' }
          : { backgroundColor: palette.bubbleAgentBg, alignSelf: 'flex-start' },
      ]}>
      <Text style={[styles.bubbleText, { color: isUser ? palette.bubbleUserText : palette.bubbleAgentText }]}>
        {message.content}
      </Text>
    </View>
  );
}

function ToolPill({ message, palette }: { message: ChatMessage; palette: Palette }) {
  const [expanded, setExpanded] = useState(false);
  const steps = message.toolSteps ?? [];
  const running = steps.some((step) => step.status === 'running');
  return (
    <Pressable
      onPress={() => setExpanded((value) => !value)}
      style={[styles.pill, { backgroundColor: palette.bgSurfaceElevated, borderColor: palette.borderSubtle }]}>
      <View style={styles.pillRow}>
        <Text style={[styles.pillText, { color: palette.textSecondary }]}>
          {running ? '◌ ' : '✓ '}
          {message.content}
        </Text>
        <ChevronDown size={14} color={palette.textTertiary} />
      </View>
      {expanded &&
        steps.map((step) => (
          <Text key={step.id} style={[styles.stepText, { color: palette.textSecondary }]}>
            · {step.label} — {step.status}
          </Text>
        ))}
    </Pressable>
  );
}

function LiveCard({ message, palette }: { message: ChatMessage; palette: Palette }) {
  const live = message.browserLive;
  if (!live) return null;
  return (
    <View style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
      <View style={styles.cardRow}>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{live.domain}</Text>
        <View style={[styles.liveBadge, { backgroundColor: palette.accentSoft }]}>
          <Text style={[styles.liveText, { color: palette.statusRunning }]}>● LIVE</Text>
        </View>
      </View>
      <View style={[styles.preview, { backgroundColor: palette.bgSurfaceElevated }]}>
        <Text style={[styles.previewText, { color: palette.textSecondary }]}>{live.stepCaption}</Text>
      </View>
      <Pressable style={[styles.takeover, { backgroundColor: palette.accentPrimary }]}>
        <Text style={styles.takeoverText}>接管操作</Text>
      </Pressable>
    </View>
  );
}

function ApprovalCard({ message, palette }: { message: ChatMessage; palette: Palette }) {
  const approval = message.approval;
  const setApprovalStatus = useMuseStore((s) => s.setApprovalStatus);
  if (!approval) return null;
  const resolved = approval.status !== 'pending';

  return (
    <View style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.statusWarning }]}>
      <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{approval.title}</Text>
      <Text style={[styles.cardCaption, { color: palette.textSecondary }]}>{approval.serviceName} · 外部操作</Text>
      {approval.details.map((detail) => (
        <View key={detail.label} style={styles.detailRow}>
          <Text style={[styles.detailLabel, { color: palette.textTertiary }]}>{detail.label}</Text>
          <Text style={[styles.detailValue, { color: palette.textPrimary }]}>{detail.value}</Text>
        </View>
      ))}
      {!resolved ? (
        <>
          <Text style={[styles.cardCaption, { color: palette.textTertiary, marginTop: Spacing.sm }]}>权限范围</Text>
          <View style={styles.scopeRow}>
            {approval.allowedScopes.map((scope) => (
              <View key={scope} style={[styles.scopePill, { backgroundColor: scope === approval.selectedScope ? palette.accentSoft : palette.bgSurfaceElevated }]}>
                <Text style={[styles.scopeText, { color: scope === approval.selectedScope ? palette.accentPrimary : palette.textSecondary }]}>{scope}</Text>
              </View>
            ))}
          </View>
          <View style={styles.approvalActions}>
            <Pressable style={[styles.approvalButton, styles.rejectButton, { borderColor: palette.borderStrong }]} onPress={() => setApprovalStatus(approval.approvalId, 'rejected')}>
              <X size={16} color={palette.textSecondary} />
              <Text style={{ color: palette.textSecondary }}>拒绝</Text>
            </Pressable>
            <Pressable style={[styles.approvalButton, { backgroundColor: palette.accentPrimary }]} onPress={() => setApprovalStatus(approval.approvalId, 'approved')}>
              <Check size={16} color="#FFFFFF" />
              <Text style={styles.approveText}>批准执行</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <Text style={[styles.resolvedText, { color: approval.status === 'approved' ? palette.statusRunning : palette.statusDanger }]}>
          {approval.status === 'approved' ? '✓ 已批准' : '✕ 已拒绝'}
        </Text>
      )}
    </View>
  );
}

function ArtifactCard({ message, palette }: { message: ChatMessage; palette: Palette }) {
  const artifact = message.artifact;
  if (!artifact) return null;
  return (
    <View style={[styles.card, { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle }]}>
      <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{artifact.title}</Text>
      <Text style={[styles.cardCaption, { color: palette.textSecondary }]}>{artifact.summary}</Text>
      <Pressable style={styles.artifactRow}>
        <Text style={[styles.linkText, { color: palette.accentPrimary }]}>打开查看</Text>
        <ExternalLink size={16} color={palette.accentPrimary} />
      </Pressable>
    </View>
  );
}

function ProactiveNotice({ message, palette }: { message: ChatMessage; palette: Palette }) {
  return (
    <LinearGradient colors={[...Colors.museAuraGradient]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.noticeGradient}>
      <View style={[styles.notice, { backgroundColor: palette.bgCanvas }]}>
        <Text style={[styles.noticeText, { color: palette.textSecondary }]}>
          ✨ Muse 主动提醒 · {message.proactiveSource ?? '刚刚'}：{message.content}
        </Text>
      </View>
    </LinearGradient>
  );
}

export default function ChatScreen() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const messages = useMuseStore((s) => s.messages);
  const addMessage = useMuseStore((s) => s.addMessage);
  const [input, setInput] = useState('');

  function send() {
    const text = input.trim();
    if (!text) return;
    addMessage({
      id: `${Date.now()}-u`,
      threadId: 'main',
      role: 'user',
      kind: 'text',
      content: text,
      createdAt: new Date().toISOString(),
      deliveryState: 'sent',
    });
    setInput('');
  }

  const renderItem = ({ item }: { item: ChatMessage }) => {
    switch (item.kind) {
      case 'tool_progress':
        return <ToolPill message={item} palette={palette} />;
      case 'browser_live':
        return <LiveCard message={item} palette={palette} />;
      case 'approval_request':
        return <ApprovalCard message={item} palette={palette} />;
      case 'artifact_card':
        return <ArtifactCard message={item} palette={palette} />;
      case 'proactive_notice':
        return <ProactiveNotice message={item} palette={palette} />;
      default:
        return <TextBubble message={item} palette={palette} />;
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.bgCanvas }]}>
      <MuseHeader />
      {Platform.OS === 'web' ? (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {messages.map((item) => (
            <View key={item.id}>{renderItem({ item })}</View>
          ))}
        </ScrollView>
      ) : (
        <FlashList
          style={styles.list}
          data={messages}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          keyboardDismissMode="interactive"
        />
      )}
      <View style={[styles.composer, { backgroundColor: palette.bgSurfaceElevated, borderColor: palette.borderSubtle }]}>
        <Pressable accessibilityLabel="添加附件" style={styles.composerIcon}>
          <Plus size={20} color={palette.textSecondary} />
        </Pressable>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="给 Muse 发消息…"
          placeholderTextColor={palette.textTertiary}
          style={[styles.input, { color: palette.textPrimary }]}
          onSubmitEditing={send}
        />
        <Pressable accessibilityLabel="发送" onPress={send} style={[styles.send, { backgroundColor: palette.accentPrimary }]}>
          <ArrowUp size={18} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { flex: 1 },
  listContent: { padding: Spacing.md, paddingBottom: 120 },
  bubble: { maxWidth: '80%', paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, borderRadius: Radius.bubble, marginBottom: Spacing.sm },
  bubbleText: { ...Typography.bodyChat },
  pill: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, marginBottom: Spacing.sm },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  pillText: { ...Typography.caption },
  stepText: { ...Typography.caption, marginTop: 4 },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: Spacing.md, marginBottom: Spacing.md },
  cardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { ...Typography.cardTitle },
  cardCaption: { ...Typography.caption, marginTop: 4 },
  liveBadge: { paddingHorizontal: Spacing.sm, paddingVertical: 2, borderRadius: Radius.pill },
  liveText: { ...Typography.caption },
  preview: { height: 120, borderRadius: Radius.sm, marginTop: Spacing.md, alignItems: 'center', justifyContent: 'center' },
  previewText: { ...Typography.caption },
  takeover: { alignSelf: 'flex-end', borderRadius: Radius.pill, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, marginTop: Spacing.sm },
  takeoverText: { color: '#FFFFFF', ...Typography.caption },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Spacing.sm },
  detailLabel: { ...Typography.caption },
  detailValue: { ...Typography.bodyChat },
  scopeRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  scopePill: { paddingHorizontal: Spacing.md, paddingVertical: 6, borderRadius: Radius.pill },
  scopeText: { ...Typography.caption },
  approvalActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
  approvalButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: Spacing.sm, borderRadius: Radius.pill },
  rejectButton: { borderWidth: 1 },
  approveText: { color: '#FFFFFF', ...Typography.caption },
  resolvedText: { ...Typography.caption, marginTop: Spacing.md },
  artifactRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.md },
  linkText: { ...Typography.caption },
  noticeGradient: { borderRadius: Radius.pill, padding: 1, marginBottom: Spacing.md },
  notice: { borderRadius: Radius.pill, padding: Spacing.sm },
  noticeText: { ...Typography.caption },
  composer: { flexDirection: 'row', alignItems: 'center', marginHorizontal: Spacing.md, marginBottom: Spacing.lg, borderWidth: 1, borderRadius: Radius.composer, paddingHorizontal: Spacing.sm, paddingVertical: Spacing.sm },
  composerIcon: { width: 32, alignItems: 'center' },
  input: { flex: 1, ...Typography.bodyChat },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
