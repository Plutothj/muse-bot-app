import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { saveCloudModel, TIER_LABELS } from '@/src/api/models';
import {
  PrimaryButton,
  Segmented,
  SecondaryButton,
  Typography,
  hairline,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { showToast } from '@/src/services/toast';
import type { CloudModelEntry, ModelTierTag } from '@/src/types/muse';

const TIER_ITEMS: ReadonlyArray<{ key: ModelTierTag; label: string }> = [
  { key: 'fast', label: TIER_LABELS.fast },
  { key: 'standard', label: TIER_LABELS.standard },
  { key: 'heavy', label: TIER_LABELS.heavy },
  { key: 'vision', label: TIER_LABELS.vision },
];

export function ModelFormModal({
  visible,
  initialModel,
  onClose,
  onSaved,
}: {
  visible: boolean;
  initialModel?: CloudModelEntry | null;
  onClose: () => void;
  onSaved?: (savedId: string) => void;
}) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const topInset =
    Platform.OS === 'android' ? Math.max(insets.top, StatusBar.currentHeight ?? 24) : insets.top;
  const bottomInset = Math.max(insets.bottom, 16);

  const isEditing = Boolean(initialModel);
  const [modelId, setModelId] = useState('');
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [tier, setTier] = useState<ModelTierTag>('standard');
  const [supportsThinking, setSupportsThinking] = useState(true);
  const [supportsVision, setSupportsVision] = useState(false);
  const [costHint, setCostHint] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setModelId(initialModel?.id ?? '');
    setLabel(initialModel?.label ?? '');
    setDescription(initialModel?.description ?? '');
    setTier(initialModel?.tier ?? 'standard');
    setSupportsThinking(initialModel?.supportsThinking ?? true);
    setSupportsVision(initialModel?.supportsVision ?? false);
    setCostHint(initialModel?.costHint ?? '');
  }, [visible, initialModel]);

  async function handleSave() {
    const trimmedId = modelId.trim();
    if (!trimmedId) {
      showToast('请填写模型 ID，例如 tencent-tokenhub/hy4-pro');
      return;
    }
    if (!/^[a-zA-Z0-9._:/-]+$/.test(trimmedId)) {
      showToast('模型 ID 仅支持字母、数字及 / - _ . : 字符');
      return;
    }
    setSaving(true);
    try {
      await saveCloudModel({
        id: trimmedId,
        label: label.trim() || undefined,
        description: description.trim(),
        tier,
        supportsThinking,
        supportsVision,
        costHint: costHint.trim(),
        previousId: initialModel && initialModel.id !== trimmedId ? initialModel.id : undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(isEditing ? '模型配置已更新' : '已添加云端模型');
      onSaved?.(trimmedId);
      onClose();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存模型失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 20,
            paddingTop: topInset + 14,
            paddingBottom: 14,
            borderBottomWidth: hairline,
            borderBottomColor: palette.borderSubtle,
          }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: palette.textPrimary }}>
            {isEditing ? '编辑云端模型' : '新增云端模型'}
          </Text>
          <Pressable hitSlop={8} onPress={onClose}>
            <Text style={{ fontSize: 14.5, color: palette.textSecondary }}>取消</Text>
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 20, gap: 16 }}>
          <View style={{ gap: 6 }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              模型 ID（provider/model-name）*
            </Text>
            <TextInput
              value={modelId}
              onChangeText={setModelId}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="例如 tencent-tokenhub/hy4-pro"
              placeholderTextColor={palette.textTertiary}
              style={{
                borderWidth: 1,
                borderColor: palette.borderSubtle,
                backgroundColor: palette.bgSurface,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 11,
                fontSize: 14.5,
                color: palette.textPrimary,
              }}
            />
            <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>
              填写网关支持的完整模型 ID；支持修改预设或自定义新增任意模型
            </Text>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>显示名称</Text>
            <TextInput
              value={label}
              onChangeText={setLabel}
              placeholder="例如 HY4 Pro（留空自动生成）"
              placeholderTextColor={palette.textTertiary}
              style={{
                borderWidth: 1,
                borderColor: palette.borderSubtle,
                backgroundColor: palette.bgSurface,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 11,
                fontSize: 14.5,
                color: palette.textPrimary,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>定位档位</Text>
            <Segmented items={TIER_ITEMS} value={tier} onChange={setTier} />
          </View>

          <View
            style={{
              backgroundColor: palette.bgSurface,
              borderRadius: 14,
              borderWidth: hairline,
              borderColor: palette.borderSubtle,
              paddingHorizontal: 14,
            }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingVertical: 12,
                borderBottomWidth: hairline,
                borderBottomColor: palette.borderSubtle,
              }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '500', color: palette.textPrimary }}>
                  支持调节思考等级
                </Text>
                <Text style={{ fontSize: 12, color: palette.textTertiary, marginTop: 2 }}>
                  开启后可在对话顶栏切换关闭 / 低 / 中 / 高推理强度
                </Text>
              </View>
              <Switch value={supportsThinking} onValueChange={setSupportsThinking} />
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingVertical: 12,
              }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '500', color: palette.textPrimary }}>
                  支持图片/视觉理解
                </Text>
                <Text style={{ fontSize: 12, color: palette.textTertiary, marginTop: 2 }}>
                  不支持视觉的模型发图时会自动安全切回视觉默认模型
                </Text>
              </View>
              <Switch value={supportsVision} onValueChange={setSupportsVision} />
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              简介备注（可选）
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="例如 适合长文档拆解与复杂规划"
              placeholderTextColor={palette.textTertiary}
              style={{
                borderWidth: 1,
                borderColor: palette.borderSubtle,
                backgroundColor: palette.bgSurface,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 11,
                fontSize: 14.5,
                color: palette.textPrimary,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              费用标签（可选）
            </Text>
            <TextInput
              value={costHint}
              onChangeText={setCostHint}
              placeholder="例如 ¥8/M"
              placeholderTextColor={palette.textTertiary}
              style={{
                borderWidth: 1,
                borderColor: palette.borderSubtle,
                backgroundColor: palette.bgSurface,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 11,
                fontSize: 14.5,
                color: palette.textPrimary,
              }}
            />
          </View>
        </ScrollView>

        <View
          style={{
            flexDirection: 'row',
            gap: 10,
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: bottomInset + 10,
            borderTopWidth: hairline,
            borderTopColor: palette.borderSubtle,
            backgroundColor: palette.bgCanvas,
          }}>
          <SecondaryButton label="取消" style={{ flex: 1 }} disabled={saving} onPress={onClose} />
          <PrimaryButton
            label={saving ? '保存中…' : '保存模型'}
            style={{ flex: 1 }}
            disabled={saving}
            onPress={() => {
              void handleSave();
            }}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
