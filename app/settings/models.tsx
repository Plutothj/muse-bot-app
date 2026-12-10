import * as Haptics from 'expo-haptics';
import { Brain, Eye, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { confirmDialog } from '@/src/components/sheets/ConfirmSheet';

import {
  deleteCloudModel,
  fetchCloudModels,
  THINKING_HINTS,
  THINKING_LABELS,
  TIER_LABELS,
  updateCloudModelPreference,
} from '@/src/api/models';
import { ModelFormModal } from '@/src/components/ModelFormModal';
import {
  PrimaryButton,
  Segmented,
  SpecPage,
  SurfaceBlock,
  TextButton,
  Typography,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { showToast } from '@/src/services/toast';
import { useMuseStore } from '@/src/store/useMuseStore';
import type { CloudModelEntry, ThinkingLevel } from '@/src/types/muse';

const THINKING_ITEMS: ReadonlyArray<{ key: ThinkingLevel; label: string }> = [
  { key: 'off', label: THINKING_LABELS.off },
  { key: 'low', label: THINKING_LABELS.low },
  { key: 'medium', label: THINKING_LABELS.medium },
  { key: 'high', label: THINKING_LABELS.high },
];

export default function CloudModelsSettingsScreen() {
  const palette = useSpecPalette();
  const cloudModels = useMuseStore((s) => s.cloudModels);
  const modelPreference = useMuseStore((s) => s.modelPreference);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<CloudModelEntry | null>(null);

  useEffect(() => {
    void refreshCatalog(true);
  }, []);

  async function refreshCatalog(silent = false) {
    setRefreshing(true);
    try {
      await fetchCloudModels();
      if (!silent) showToast('云端模型列表已刷新');
    } catch (error) {
      if (!silent) showToast(error instanceof Error ? error.message : '加载云端模型失败');
    } finally {
      setRefreshing(false);
    }
  }

  async function applyPreference(patch: Partial<typeof modelPreference>): Promise<boolean> {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    const next = {
      mode: patch.mode ?? modelPreference.mode,
      modelId:
        patch.modelId !== undefined
          ? patch.modelId
          : (patch.mode ?? modelPreference.mode) === 'auto'
            ? null
            : modelPreference.modelId,
      thinkingLevel: patch.thinkingLevel ?? modelPreference.thinkingLevel,
    };
    Haptics.selectionAsync();
    try {
      await updateCloudModelPreference(next);
      showToast('模型设置已更新');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存偏好失败，未切换模型');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function confirmDelete(model: CloudModelEntry) {
    void confirmDialog({
      title: model.isPreset ? `隐藏预设「${model.label}」？` : `删除模型「${model.label}」？`,
      message: model.isPreset
        ? '隐藏后不再显示在切换列表中，你随时可以重新添加同一个模型 ID 恢复。'
        : '删除后不可恢复，若当前正使用该模型将自动切回智能路由（Auto）。',
      confirmLabel: model.isPreset ? '隐藏' : '删除',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      void deleteCloudModel(model.id)
        .then(() => showToast(model.isPreset ? '已隐藏' : '已删除'))
        .catch((error) => showToast(error instanceof Error ? error.message : '操作失败'));
    });
  }

  const activeEntry =
    modelPreference.mode === 'manual' && modelPreference.modelId
      ? cloudModels.find((m) => m.id === modelPreference.modelId)
      : undefined;
  const supportsThinking =
    modelPreference.mode === 'auto' ? true : (activeEntry?.supportsThinking ?? true);

  return (
    <SpecPage
      header={{ left: 'back', title: '云端模型与思考' }}
      contentContainerStyle={{ gap: 18 }}>
      <SurfaceBlock style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: palette.textPrimary }}>
              全局默认策略
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
              {modelPreference.mode === 'auto'
                ? '当前：智能路由（Auto）· 按任务难度自动选模'
                : `当前锁定：${activeEntry?.label ?? modelPreference.modelId}`}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              void refreshCatalog(false);
            }}
            hitSlop={8}
            style={{ padding: 6 }}>
            <RefreshCw size={16} color={refreshing ? palette.accentPrimary : palette.textSecondary} />
          </Pressable>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>全局默认思考等级</Text>
          <View style={{ opacity: supportsThinking ? 1 : 0.45 }} pointerEvents={supportsThinking ? 'auto' : 'none'}>
            <Segmented
              items={THINKING_ITEMS}
              value={modelPreference.thinkingLevel}
              onChange={(level) => applyPreference({ thinkingLevel: level })}
            />
          </View>
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>
            {supportsThinking
              ? THINKING_HINTS[modelPreference.thinkingLevel]
              : '当前选中模型不支持调节思考等级'}
          </Text>
        </View>
      </SurfaceBlock>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textSecondary }}>
            模型列表（按供应商配置）
          </Text>
          <TextButton
            label="+ 添加模型 ID"
            tone="accent"
            onPress={() => {
              setEditingModel(null);
              setFormOpen(true);
            }}
          />
        </View>

        <View
          style={{
            borderRadius: 14,
            backgroundColor: palette.bgSurface,
            borderWidth: hairline,
            borderColor: palette.borderSubtle,
            overflow: 'hidden',
          }}>
          <Pressable
            onPress={() => applyPreference({ mode: 'auto', modelId: null })}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingVertical: 13,
              backgroundColor: modelPreference.mode === 'auto' ? palette.accentSoft : 'transparent',
              borderBottomWidth: cloudModels.length > 0 ? hairline : 0,
              borderBottomColor: palette.borderSubtle,
            }}>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} color={palette.accentPrimary} />
                <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>
                  智能路由（Auto）
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                简单对话走快速层，复杂规划/控机自动切主力与重度模型
              </Text>
            </View>
            <Text
              style={{
                fontSize: 12.5,
                fontWeight: '600',
                color: modelPreference.mode === 'auto' ? palette.accentPrimary : palette.textTertiary,
              }}>
              {modelPreference.mode === 'auto' ? '使用中' : '设为默认'}
            </Text>
          </Pressable>

          {cloudModels.map((model, index) => {
            const active = modelPreference.mode === 'manual' && modelPreference.modelId === model.id;
            return (
              <View
                key={model.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  backgroundColor: active ? palette.accentSoft : 'transparent',
                  borderBottomWidth: index === cloudModels.length - 1 ? 0 : hairline,
                  borderBottomColor: palette.borderSubtle,
                }}>
                <Pressable
                  disabled={saving}
                  onPress={() => {
                    if (!model.available) { setEditingModel(model); setFormOpen(true); return; }
                    void applyPreference({ mode: 'manual', modelId: model.id });
                  }}
                  style={{ flex: 1, gap: 3 }}>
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
                    {model.supportsThinking ? <Brain size={12.5} color={palette.textTertiary} /> : null}
                    {model.supportsVision ? <Eye size={12.5} color={palette.textTertiary} /> : null}
                  </View>
                  <Text style={{ fontSize: 12, color: palette.textSecondary }} numberOfLines={2}>
                    {[model.description, model.costHint].filter(Boolean).join(' · ') || '点击设为默认云端模型'}
                  </Text>
                  <Text style={{ fontSize: 11, color: palette.textTertiary }} numberOfLines={1}>
                    {model.id}
                  </Text>
                </Pressable>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Pressable
                    accessibilityLabel={`编辑 ${model.label}`}
                    hitSlop={8}
                    onPress={() => {
                      setEditingModel(model);
                      setFormOpen(true);
                    }}
                    style={{ padding: 6 }}>
                    <Pencil size={15} color={palette.textSecondary} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`删除 ${model.label}`}
                    hitSlop={8}
                    onPress={() => confirmDelete(model)}
                    style={{ padding: 6 }}>
                    <Trash2 size={15} color={palette.textTertiary} />
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      </View>

      <PrimaryButton
        label={saving ? '正在验证模型…' : '配置模型供应商'}
        disabled={saving}
        onPress={() => {
          setEditingModel(null);
          setFormOpen(true);
        }}
      />

      <ModelFormModal
        visible={formOpen}
        initialModel={editingModel}
        onSaved={(modelId) => applyPreference({ mode: 'manual', modelId })}
        onClose={() => {
          setFormOpen(false);
          setEditingModel(null);
        }}
      />
    </SpecPage>
  );
}
