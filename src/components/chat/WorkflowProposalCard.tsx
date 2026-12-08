import * as Haptics from 'expo-haptics';
import { Clock, ShieldAlert, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import type { WorkflowRecord } from '@/src/types/muse';

/**
 * Proposal card for a user-authored automation.
 *
 * A minimal vertical node chain (trigger → steps → output) instead of a
 * node-graph editor. Enabling it is an explicit action: the workflow is created
 * disabled server-side, so nothing runs until this button is pressed.
 */
function Node({
  label,
  detail,
  requiresApproval,
  palette,
  last,
}: {
  label: string;
  detail?: string;
  requiresApproval?: boolean;
  palette: FlatColorScheme;
  last?: boolean;
}) {
  return (
    <View style={styles.nodeRow}>
      <View style={styles.railColumn}>
        <View style={[styles.nodeDot, { borderColor: palette.primary }]} />
        {!last ? <View style={[styles.railLine, { backgroundColor: palette.border }]} /> : null}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 10 }}>
        <View style={styles.nodeLabelRow}>
          <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '600', flex: 1 }}>
            {label}
          </Text>
          {requiresApproval ? (
            <View style={[styles.approvalTag, { backgroundColor: palette.warningSoft }]}>
              <ShieldAlert size={10} color={palette.warning} />
              <Text style={{ color: palette.warning, fontSize: 10 }}>需审批</Text>
            </View>
          ) : null}
        </View>
        {detail ? (
          <Text style={{ color: palette.textTertiary, fontSize: 11.5 }} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function WorkflowProposalCard({ workflow }: { workflow: WorkflowRecord }) {
  const palette = useFlatPalette();
  const upsertWorkflow = useMuseStore((s) => s.upsertWorkflow);
  const [enabled, setEnabled] = useState(workflow.enabled);
  const [busy, setBusy] = useState(false);

  async function enable() {
    if (busy || enabled) return;
    setBusy(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      await apiFetch(`/v1/workflows/${workflow.id}/toggle`, {
        method: 'POST',
        body: { enabled: true },
      });
      setEnabled(true);
      upsertWorkflow({ ...workflow, enabled: true });
    } catch (error) {
      console.warn('[workflow] enable failed', error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.primary }]}>
      <View style={styles.header}>
        <Sparkles size={15} color={palette.primary} />
        <Text style={{ color: palette.text, fontSize: 14.5, fontWeight: '700', flex: 1 }}>
          {workflow.name}
        </Text>
        <View style={[styles.triggerChip, { backgroundColor: palette.primarySoft }]}>
          <Clock size={11} color={palette.primary} />
          <Text style={{ color: palette.primary, fontSize: 10.5, fontWeight: '600' }}>
            {workflow.trigger.humanLabel}
          </Text>
        </View>
      </View>

      {workflow.description ? (
        <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 4 }}>
          {workflow.description}
        </Text>
      ) : null}

      <View style={styles.chain}>
        <Node label="触发条件" detail={workflow.trigger.humanLabel} palette={palette} />
        {workflow.steps.map((step, index) => (
          <Node
            key={step.stepId}
            label={`${index + 1}. ${step.label}`}
            detail={step.agentOrTool}
            requiresApproval={step.requiresApproval}
            palette={palette}
          />
        ))}
        <Node
          label="输出"
          detail={
            workflow.outputSurface === 'feed'
              ? '写入简报 Feed'
              : workflow.outputSurface === 'artifact'
                ? '生成 Artifact'
                : '主对话主动提醒'
          }
          palette={palette}
          last
        />
      </View>

      <View style={styles.actions}>
        <Pressable
          disabled={busy || enabled}
          onPress={enable}
          style={[
            styles.enableButton,
            { backgroundColor: enabled ? palette.surfaceAlt : palette.primary, opacity: busy ? 0.7 : 1 },
          ]}>
          <Text style={{ color: enabled ? palette.textSecondary : '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
            {enabled ? '已启用' : busy ? '启用中…' : '启用自动化'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 13 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  triggerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  chain: { marginTop: 12 },
  nodeRow: { flexDirection: 'row', gap: 9 },
  railColumn: { width: 12, alignItems: 'center' },
  nodeDot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2, marginTop: 3 },
  railLine: { width: 1.5, flex: 1, marginTop: 2 },
  nodeLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  approvalTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  actions: { flexDirection: 'row', marginTop: 12 },
  enableButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    paddingVertical: 10,
  },
});
