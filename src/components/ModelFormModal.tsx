import * as Haptics from 'expo-haptics';
import { Check, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StatusBar, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { configureModelProvider, fetchCloudModels, fetchModelProviders } from '@/src/api/models';
import { PrimaryButton, SecondaryButton, Typography, useSpecPalette } from '@/src/components/ui/spec';
import { Page, Radius } from '@/src/theme/tokens';
import type { CloudModelEntry, ModelProviderEntry } from '@/src/types/muse';

type Props = {
  visible: boolean;
  initialModel?: CloudModelEntry | null;
  onClose: () => void;
  onSaved?: (modelId: string) => void | boolean | Promise<void | boolean>;
};

export function ModelFormModal({ visible, initialModel, onClose, onSaved }: Props) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const [providers, setProviders] = useState<ModelProviderEntry[]>([]);
  const [reload, setReload] = useState(0);
  const [providerId, setProviderId] = useState('');
  const [preview, setPreview] = useState<ModelProviderEntry | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [modelId, setModelId] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'loading' | 'discovery' | 'saving' | null>(null);
  const generation = useRef(0);
  const working = useRef(false);
  const provider = preview ?? providers.find((entry) => entry.id === providerId);
  const models = provider?.models ?? [];
  const filteredModels = models.filter((model) => `${model.label} ${model.id}`.toLowerCase().includes(search.toLowerCase()));

  useEffect(() => {
    const current = ++generation.current;
    setApiKey('');
    setProviders([]);
    setPreview(null);
    setError('');
    setSearch('');
    setModelId('');
    working.current = false;
    if (!visible) { setBusy(null); return; }
    setBusy('loading');
    void fetchModelProviders().then((entries) => {
      if (generation.current !== current) return;
      setProviders(entries);
      const initialProvider = initialModel?.providerId ?? initialModel?.id.split('/')[0];
      setProviderId(entries.find((entry) => entry.id === initialProvider)?.id ?? entries[0]?.id ?? '');
      setModelId(initialModel?.id ?? '');
    }).catch((failure: unknown) => {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : '加载供应商失败');
    }).finally(() => {
      if (generation.current === current) setBusy(null);
    });
    return () => { generation.current += 1; };
  }, [visible, initialModel, reload]);

  function chooseProvider(nextId: string) {
    if (busy === 'saving') return;
    generation.current += 1;
    working.current = false;
    setBusy(null);
    setProviderId(nextId);
    setPreview(null);
    setApiKey('');
    setModelId('');
    setSearch('');
    setError('');
    void Haptics.selectionAsync();
  }

  function close() {
    if (busy === 'saving') return;
    generation.current += 1;
    setApiKey('');
    onClose();
  }

  async function discoverModels() {
    if (!providerId || working.current) return;
    const current = generation.current;
    working.current = true;
    setBusy('discovery');
    setError('');
    try {
      const result = await configureModelProvider(providerId, { apiKey: apiKey.trim() || undefined });
      if (generation.current !== current) return;
      setPreview(result);
      setModelId('');
      if (result.models.length === 0) setError('该 Key 暂无可选对话模型，请检查供应商账号的模型开通状态。');
    } catch (failure) {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : '获取模型列表失败');
    } finally {
      if (generation.current === current) { working.current = false; setBusy(null); }
    }
  }

  async function save() {
    if (!modelId || !providerId || working.current) return;
    const current = generation.current;
    working.current = true;
    setBusy('saving');
    setError('');
    try {
      await configureModelProvider(providerId, { apiKey: apiKey.trim() || undefined, modelId });
      await fetchCloudModels();
      if (generation.current !== current) return;
      setApiKey('');
      const selected = await onSaved?.(modelId);
      if (selected === false) { setError('模型已保存，但切换未成功；当前选择保持不变，请重试。'); return; }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (failure) {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : '模型验证失败，未切换');
    } finally {
      if (generation.current === current) { working.current = false; setBusy(null); }
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
        <View style={{ paddingTop: Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 0), paddingHorizontal: Page.gutter }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
            <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>模型供应商</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭供应商配置" disabled={busy === 'saving'} onPress={close} style={{ padding: 12 }}>
              <X size={22} color={palette.textSecondary} />
            </Pressable>
          </View>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: Page.gutter, paddingBottom: 24, gap: 20 }}>
          <Text style={[Typography.bodyChat, { color: palette.textSecondary }]}>选供应商，填入自己的 Key，再从真实模型列表中选择。不需要手填服务地址或模型 ID。</Text>
          {busy === 'loading' ? <ActivityIndicator accessibilityLabel="正在加载供应商" color={palette.accentPrimary} /> : null}
          <View style={{ gap: 10 }}>
            <Text style={[Typography.sectionTitle, { color: palette.textPrimary }]}>1 · 选择供应商</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {providers.map((entry) => (
                <Pressable key={entry.id} accessibilityRole="radio" accessibilityState={{ selected: providerId === entry.id }} disabled={busy === 'saving'} onPress={() => chooseProvider(entry.id)} style={{ minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, borderRadius: Radius.md, borderWidth: 1, borderColor: providerId === entry.id ? palette.accentPrimary : palette.borderSubtle, backgroundColor: providerId === entry.id ? palette.accentSoft : palette.bgSurface }}>
                  <Text style={[Typography.bodyChat, { color: providerId === entry.id ? palette.accentPrimary : palette.textPrimary }]}>{entry.label}{entry.configured ? ' · 已配置' : ''}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          {provider ? <>
            <View style={{ gap: 10 }}>
              <Text style={[Typography.sectionTitle, { color: palette.textPrimary }]}>2 · API Key</Text>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>{provider.baseUrl}</Text>
              <TextInput accessibilityLabel={`${provider.label} API Key`} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" editable={!busy} value={apiKey} onChangeText={(value) => { setApiKey(value); setPreview(null); setModelId(''); setError(''); }} placeholder={provider.configured ? '已配置，留空使用原 Key；输入可更换' : '粘贴该供应商的 API Key'} placeholderTextColor={palette.textTertiary} style={{ minHeight: 50, borderWidth: 1, borderColor: palette.borderSubtle, borderRadius: Radius.md, paddingHorizontal: 14, color: palette.textPrimary, backgroundColor: palette.bgSurface }} />
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>Key 将发送到你连接的 Muse 服务端并加密保存，不写入聊天或手机配置缓存。请仅连接可信的 HTTPS 服务端。</Text>
              <SecondaryButton label={busy === 'discovery' ? '正在获取模型…' : '获取 / 刷新模型列表'} disabled={Boolean(busy) || (!apiKey.trim() && !provider.configured)} onPress={() => void discoverModels()} />
            </View>
            <View style={{ gap: 10 }}>
              <Text style={[Typography.sectionTitle, { color: palette.textPrimary }]}>3 · 选择模型{models.length ? `（${models.length}）` : ''}</Text>
              {models.length ? <TextInput accessibilityLabel="搜索供应商模型" value={search} onChangeText={setSearch} placeholder="搜索模型名称" placeholderTextColor={palette.textTertiary} style={{ minHeight: 46, paddingHorizontal: 14, color: palette.textPrimary, backgroundColor: palette.bgSubtle, borderRadius: Radius.md }} /> : <Text style={[Typography.bodyChat, { color: palette.textSecondary }]}>填写 Key 后获取列表。只有供应商返回的模型会显示在这里。</Text>}
              {filteredModels.map((model) => (
                <Pressable key={model.id} accessibilityRole="radio" accessibilityState={{ selected: model.id === modelId }} disabled={Boolean(busy)} onPress={() => { setModelId(model.id); setError(''); void Haptics.selectionAsync(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1, borderColor: model.id === modelId ? palette.accentPrimary : palette.borderSubtle, backgroundColor: model.id === modelId ? palette.accentSoft : palette.bgSurface, borderRadius: Radius.md }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={[Typography.bodyChat, { color: palette.textPrimary }]}>{model.label}</Text>
                    <Text style={[Typography.caption, { color: palette.textSecondary }]}>{model.id}</Text>
                  </View>
                  {model.id === modelId ? <Check size={20} color={palette.accentPrimary} /> : null}
                </Pressable>
              ))}
              {models.length > 0 && filteredModels.length === 0 ? <Text style={{ color: palette.textSecondary }}>没有匹配的模型，请换个关键词。</Text> : null}
            </View>
          </> : null}
          {!providers.length && !busy ? <SecondaryButton label="重试加载供应商" onPress={() => setReload((value) => value + 1)} /> : null}
        </ScrollView>
        <View style={{ paddingHorizontal: Page.gutter, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16), gap: 8, borderTopWidth: 1, borderTopColor: palette.borderSubtle }}>
          {error ? <Text accessibilityRole="alert" style={[Typography.caption, { color: palette.statusDanger }]}>{error}</Text> : null}
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>验证会发送少量测试请求，可能产生费用。失败不会切换当前模型。</Text>
          <PrimaryButton label={busy === 'saving' ? '正在验证并切换…' : '验证并使用此模型'} disabled={Boolean(busy) || !models.some((model) => model.id === modelId)} onPress={() => void save()} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
