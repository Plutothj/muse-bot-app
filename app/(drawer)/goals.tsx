import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { restorePII } from '@/src/ai/local/piiRedaction';
import {
  FieldLabel,
  PrimaryButton,
  ProgressBar,
  SpecPage,
  TextButton,
  hairline,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Typography } from '@/src/theme/tokens';
import type { GoalItem } from '@/src/types/muse';

/**
 * 目标与习惯 — title + progress ratio + 6px bar + one check-in action.
 *
 * The prototype removes the expandable checklist: a goal reads as one line and
 * one bar, and 打卡 advances it by one step. Details stay in the chat where
 * they were agreed.
 */

function statusLabel(goal: GoalItem): string {
  if (goal.status === 'completed') return '已完成';
  if (goal.status === 'needs_input') return '等待你确认';
  return '进行中';
}

export default function GoalsScreen() {
  const palette = useSpecPalette();
  const goals = useMuseStore((s) => s.goals);
  const toggleGoalStep = useMuseStore((s) => s.toggleGoalStep);
  const addGoal = useMuseStore((s) => s.addGoal);
  const markSpaceSeen = useMuseStore((s) => s.markSpaceSeen);

  const focusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      markSpaceSeen('goals', useMuseStore.getState().goals.map((item) => item.id));
      return () => {
        focusedRef.current = false;
      };
    }, [markSpaceSeen]),
  );

  useEffect(() => {
    if (focusedRef.current) {
      markSpaceSeen('goals', goals.map((item) => item.id));
    }
  }, [goals, markSpaceSeen]);

  const sheetRef = useRef<BottomSheetModal>(null);
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('3');
  const [unit, setUnit] = useState('次');

  function checkIn(goal: GoalItem) {
    const next = goal.steps.find((step) => !step.done);
    if (!next) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleGoalStep(goal.id, next.id);
    const updated = useMuseStore.getState().goals.find((item) => item.id === goal.id);
    if (updated) {
      void apiFetch(`/v1/goals/${goal.id}`, {
        method: 'PATCH',
        body: {
          progress: updated.progress,
          steps: updated.steps.map((step) => ({ id: step.id, text: step.text, done: step.done })),
        },
      }).catch((error) => console.warn('[goals] check-in sync failed', error));
    }
  }

  function createGoal() {
    const name = title.trim();
    if (!name) return;
    const count = Math.max(1, Math.min(30, Number(target) || 3));
    const label = unit.trim() || '次';
    const id = `goal-${Date.now()}`;
    const steps = Array.from({ length: count }, (_, index) => ({
      id: `${id}-s${index + 1}`,
      text: `${label} ${index + 1}`,
      done: false,
    }));
    const draft: GoalItem = {
      id,
      title: name,
      progress: 0,
      status: 'active',
      scheduleLabel: `目标 ${count} ${label}`,
      steps,
      linkedArtifactIds: [],
      linkedThreadId: 'main',
    };
    addGoal(draft);
    // Persist to the cloud too; a local-only goal is overwritten by the next sync.
    void apiFetch('/v1/goals', {
      method: 'POST',
      body: {
        id: draft.id,
        title: draft.title,
        progress: 0,
        status: draft.status,
        steps,
      },
    }).catch((error) => console.warn('[goals] create failed', error));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setTitle('');
    setTarget('3');
    setUnit('次');
    sheetRef.current?.dismiss();
  }

  return (
    <View style={{ flex: 1 }}>
      <SpecPage
        header={{ right: <TextButton label="新建" onPress={() => sheetRef.current?.present()} style={{ paddingHorizontal: 8 }} /> }}
        title="目标与习惯"
        subtitle="轻点打卡更新进度，Muse 会结合日程主动提醒">
        {goals.length === 0 ? (
          <View style={{ paddingVertical: 56, alignItems: 'center', gap: 6 }}>
            <Text style={[Typography.rowTitle, { color: palette.textSecondary }]}>还没有目标</Text>
            <Text style={[Typography.caption, { color: palette.textTertiary }]}>
              在对话里告诉 Muse 你想达成什么，它会帮你拆解追踪
            </Text>
          </View>
        ) : (
          <View>
            {goals.map((goal, index) => {
              const done = goal.steps.filter((step) => step.done).length;
              const total = goal.steps.length;
              const completed = total > 0 && done >= total;
              return (
                <View
                  key={goal.id}
                  style={{
                    paddingVertical: 16,
                    borderBottomWidth: index === goals.length - 1 ? 0 : hairline,
                    borderBottomColor: palette.borderSubtle,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[Typography.rowTitle, { color: palette.textPrimary, fontWeight: '600' }]}>
                        {restorePII(goal.title)}
                      </Text>
                      <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                        {goal.scheduleLabel ?? statusLabel(goal)}
                        {total > 0 ? ` · ${done} / ${total} 步` : ''}
                      </Text>
                    </View>
                    <TextButton
                      label={completed ? '已完成' : '打卡 +1'}
                      tone={completed ? 'muted' : 'accent'}
                      onPress={() => checkIn(goal)}
                    />
                  </View>
                  <ProgressBar progress={(done / Math.max(1, total)) * 100} />
                </View>
              );
            })}
          </View>
        )}
      </SpecPage>

      <BottomSheetModal
        ref={sheetRef}
        snapPoints={['58%']}
        enableDynamicSizing={false}
        keyboardBehavior="interactive"
        backdropComponent={(props) => (
          <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.44} pressBehavior="close" />
        )}
        backgroundStyle={sheetBackground(palette)}
        handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}>
        <BottomSheetScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 28 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>新建目标或提醒</Text>
          <View style={{ marginTop: 16, gap: 12 }}>
            <View>
              <FieldLabel>标题</FieldLabel>
              <SheetField value={title} onChangeText={setTitle} placeholder="例如：每周阅读 3 小时" />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <FieldLabel>目标次数</FieldLabel>
                <SheetField value={target} onChangeText={setTarget} keyboardType="number-pad" placeholder="3" />
              </View>
              <View style={{ flex: 1 }}>
                <FieldLabel>单位</FieldLabel>
                <SheetField value={unit} onChangeText={setUnit} placeholder="次" />
              </View>
            </View>
            <PrimaryButton label="保存并启用提醒" onPress={createGoal} disabled={!title.trim()} style={{ marginTop: 4 }} />
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>
    </View>
  );
}

/** Sheet-local input: gorhom's text input participates in the sheet's keyboard handling. */
function SheetField(props: React.ComponentProps<typeof BottomSheetTextInput>) {
  const palette = useSpecPalette();
  return (
    <BottomSheetTextInput
      placeholderTextColor={palette.textTertiary}
      {...props}
      style={{
        width: '100%',
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: palette.borderSubtle,
        backgroundColor: palette.bgSubtle,
        color: palette.textPrimary,
        fontSize: 14.5,
        includeFontPadding: false,
      }}
    />
  );
}
