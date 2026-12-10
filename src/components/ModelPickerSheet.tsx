import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Brain, Check, Eye, Plus, Sparkles } from 'lucide-react-native';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { Pressable, Switch, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import {
  fetchCloudModels,
  resolveEffectiveModelPreference,
  THINKING_HINTS,
  THINKING_LABELS,
  TIER_LABELS,
  updateCloudModelPreference,
  validateCloudModel,
} from '@/src/api/models';
import { ModelFormModal } from '@/src/components/ModelFormModal';
import {
  Segmented,
  TextButton,
  Typography,
  hairline,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { ModelPreference, ThinkingLevel } from '@/src/types/muse';

export type ModelPickerHandle = {
  open: (options?: { threadId?: string }) => void;
  dismiss: () => void;
};

/**
 * Pressable with static styles: the callback form of `style` drops the layout
 * on this RN build, which collapsed rows into a vertical stack.
 */
function PickerRow({ children, onPress, disabled, style }: {
  children: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  style: StyleProp<ViewStyle>;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[style, pressed && !disabled ? { opacity: 0.72 } : null]}>
      {children}
    </Pressable>
  );
}

const THINKING_ITEMS: ReadonlyArray<{ key: ThinkingLevel; label: string }> = [
  { key: 'off', label: THINKING_LABELS.off },
  { key: 'low', label: THINKING_LABELS.low },
  { key: 'medium', label: THINKING_LABELS.medium },
  { key: 'high', label: THINKING_LABELS.high },
];

export const ModelPickerSheet = forwardRef<ModelPickerHandle>(function ModelPickerSheet(_props, ref) {
  const palette = useSpecPalette();
  const sheetRef = useRef<BottomSheetModal>(null);
  const [threadId, setThreadId] = useState('main');
  const [visible, setVisible] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);

  const cloudModels = useMuseStore((s) => s.cloudModels);
  const modelPreference = useMuseStore((s) => s.modelPreference);
  const threadModelOverrides = useMuseStore((s) => s.threadModelOverrides);
  const setThreadModelOverride = useMuseStore((s) => s.setThreadModelOverride);

  useImperativeHandle(
    ref,
    () => ({
      open: (options) => {
        setThreadId(options?.threadId || useMuseStore.getState().activeThreadId || 'main');
        sheetRef.current?.present();
      },
      dismiss: () => sheetRef.current?.dismiss(),
    }),
    [],
  );

  useEffect(() => {
    if (!visible) return;
    void fetchCloudModels().catch((error: unknown) => showToast(error instanceof Error ? error.message : '加载模型失败'));
  }, [visible]);

  const effective = resolveEffectiveModelPreference(
    { cloudModels, modelPreference, threadModelOverrides },
    threadId,
  );
  const activePref = effective.preference;
  const scopeThreadOnly = effective.isThreadOverride;
  const supportsThinking = effective.supportsThinking;

  async function commitPreference(patch: Partial<ModelPreference>, nextScopeThreadOnly = scopeThreadOnly): Promise<boolean> {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    const nextMode = patch.mode ?? activePref.mode;
    const nextModelId =
      patch.modelId !== undefined
        ? patch.modelId
        : nextMode === 'auto'
          ? null
          : activePref.modelId;
    const nextPref: ModelPreference = {
      mode: nextMode === 'manual' && nextModelId ? 'manual' : 'auto',
      modelId: nextMode === 'auto' ? null : nextModelId,
      thinkingLevel: patch.thinkingLevel ?? activePref.thinkingLevel,
    };

    Haptics.selectionAsync();

    try {
      if (nextScopeThreadOnly) {
        if (nextPref.mode === 'manual' && nextPref.modelId) await validateCloudModel(nextPref.modelId);
        setThreadModelOverride(threadId, nextPref);
      } else {
        await updateCloudModelPreference(nextPref);
      }
      showToast('模型已切换');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : '模型验证失败，保留原设置');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function toggleScope(nextOnlyThisThread: boolean) {
    if (savingRef.current) return;
    Haptics.selectionAsync();
    if (nextOnlyThisThread) {
      setThreadModelOverride(threadId, { ...activePref });
      showToast('当前修改仅作用于本对话');
    } else {
      setThreadModelOverride(threadId, null);
      showToast('已恢复全局云端模型设置');
    }
  }

  return (
    <>
      <BottomSheetModal
        ref={sheetRef}
        onChange={(index) => setVisible(index >= 0)}
        onDismiss={() => setVisible(false)}
        snapPoints={['68%', '90%']}
        enableDynamicSizing={false}
        backdropComponent={(props) => (
          <BottomSheetBackdrop
            {...props}
            appearsOnIndex={0}
            disappearsOnIndex={-1}
            opacity={0.44}
            pressBehavior="close"
          />
        )}
        backgroundStyle={sheetBackground(palette)}
        handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}>
        <BottomSheetScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 32, gap: 16 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>
              云端模型与思考
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setAddOpen(true);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: palette.accentSoft,
                }}>
                <Plus size={13} color={palette.accentPrimary} strokeWidth={2.4} />
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: palette.accentPrimary }}>
                  配置供应商
                </Text>
              </Pressable>
              <TextButton
                label="管理 ›"
                tone="muted"
                onPress={() => {
                  sheetRef.current?.dismiss();
                  router.push('/settings/models' as never);
                }}
              />
            </View>
          </View>

          <View
            style={{
              borderRadius: 14,
              backgroundColor: palette.bgSurface,
              borderWidth: hairline,
              borderColor: palette.borderSubtle,
              overflow: 'hidden',
            }}>
            <PickerRow
              onPress={() => commitPreference({ mode: 'auto', modelId: null })}
              style={[
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 13,
                  backgroundColor:
                    activePref.mode === 'auto' ? palette.accentSoft : 'transparent',
                  borderBottomWidth: cloudModels.length > 0 ? hairline : 0,
                  borderBottomColor: palette.borderSubtle,
                },
              ]}>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={14} color={palette.accentPrimary} />
                  <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
                    智能路由（Auto）
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1.5,
                      borderRadius: 999,
                      backgroundColor: palette.accentSoft,
                    }}>
                    <Text style={{ fontSize: 10.5, fontWeight: '600', color: palette.accentPrimary }}>
                      推荐
                    </Text>
                  </View>
                </View>
                <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                  简单问答极速响应，复杂规划与手机控机自动升档
                </Text>
              </View>
              {activePref.mode === 'auto' ? (
                <Check size={17} color={palette.accentPrimary} strokeWidth={2.5} />
              ) : null}
            </PickerRow>

            {cloudModels.map((model, index) => {
              const selected = activePref.mode === 'manual' && activePref.modelId === model.id;
              return (
                <PickerRow
                  key={model.id}
                  disabled={saving}
                  onPress={() => {
                    if (!model.available) { setAddOpen(true); return; }
                    void commitPreference({ mode: 'manual', modelId: model.id });
                  }}
                  style={[
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      backgroundColor: selected ? palette.accentSoft : 'transparent',
                      borderBottomWidth: index === cloudModels.length - 1 ? 0 : hairline,
                      borderBottomColor: palette.borderSubtle,
                    },
                  ]}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
                        {model.label}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 1.5,
                          borderRadius: 999,
                          backgroundColor: palette.bgSubtle,
                        }}>
                        <Text style={{ fontSize: 10.5, fontWeight: '600', color: palette.textSecondary }}>
                          {model.available ? model.providerId ?? TIER_LABELS[model.tier] : '待配置'}
                        </Text>
                      </View>
                      {!model.isPreset ? (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                            borderRadius: 999,
                            backgroundColor: palette.accentSoft,
                          }}>
                          <Text style={{ fontSize: 10.5, fontWeight: '600', color: palette.accentPrimary }}>
                            自定义
                          </Text>
                        </View>
                      ) : null}
                      {model.supportsThinking ? (
                        <Brain size={12.5} color={palette.textTertiary} />
                      ) : null}
                      {model.supportsVision ? (
                        <Eye size={12.5} color={palette.textTertiary} />
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 12, color: palette.textSecondary }} numberOfLines={2}>
                      {[model.description, model.costHint].filter(Boolean).join(' · ') || model.id}
                    </Text>
                    <Text style={{ fontSize: 11, color: palette.textTertiary }} numberOfLines={1}>
                      {model.id}
                    </Text>
                  </View>
                  {selected ? (
                    <Check size={17} color={palette.accentPrimary} strokeWidth={2.5} />
                  ) : null}
                </PickerRow>
              );
            })}
          </View>

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary }}>
                思考等级
              </Text>
              {!supportsThinking ? (
                <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>
                  当前模型不支持调节思考等级
                </Text>
              ) : null}
            </View>
            <View style={{ opacity: supportsThinking ? 1 : 0.45 }} pointerEvents={supportsThinking ? 'auto' : 'none'}>
              <Segmented
                items={THINKING_ITEMS}
                value={activePref.thinkingLevel}
                onChange={(level) => commitPreference({ thinkingLevel: level })}
              />
            </View>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              {supportsThinking
                ? THINKING_HINTS[activePref.thinkingLevel]
                : '该模型将直接输出结果，不额外开启思考链'}
            </Text>
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingVertical: 11,
              borderRadius: 14,
              backgroundColor: palette.bgSurface,
              borderWidth: hairline,
              borderColor: palette.borderSubtle,
            }}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textPrimary }}>
                仅当前对话生效
              </Text>
              <Text style={{ fontSize: 11.5, color: palette.textTertiary, marginTop: 1 }}>
                {scopeThreadOnly
                  ? `已为「${threadId === 'main' ? '主对话' : '当前对话'}」单独锁定配置`
                  : '关闭时作为全局默认配置同步云端'}
              </Text>
            </View>
            <Switch value={scopeThreadOnly} disabled={saving} onValueChange={toggleScope} />
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>

      <ModelFormModal
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        onSaved={(newId) => commitPreference({ mode: 'manual', modelId: newId })}
      />
    </>
  );
});
