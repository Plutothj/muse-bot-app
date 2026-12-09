import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import { forwardRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useSpecPalette, sheetBackground } from '@/src/components/ui/spec';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useMuseChat } from '@/src/services/useMuseChat';

/**
 * 侧边快聊 — a contextual chat sheet over the current page.
 *
 * It talks to the active thread through its own chat instance (the same pattern
 * as /voice), so the main transcript and this sheet never lock each other's
 * stream. Replies land in the shared store and appear in the chat behind.
 */
export const SideChatSheet = forwardRef<BottomSheetModal>(function SideChatSheet(_props, ref) {
  const palette = useSpecPalette();
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const { messages, sendMessage, status } = useMuseChat(activeThreadId, 'side-sheet');
  const [draft, setDraft] = useState('');

  const visible = messages
    .map((message) => ({
      id: message.id,
      role: message.role,
      text: (message.parts ?? [])
        .filter((part) => part.type === 'text' && 'text' in part)
        .map((part) => (part as { text: string }).text)
        .join('')
        .trim(),
    }))
    .filter((message) => message.text.length > 0)
    .slice(-20);

  const streaming = status === 'streaming' || status === 'submitted';

  function send() {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft('');
    void sendMessage({ text });
  }

  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={['64%']}
      enableDynamicSizing={false}
      keyboardBehavior="interactive"
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.44} pressBehavior="close" />
      )}
      backgroundStyle={sheetBackground(palette)}
      handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}>
      <View style={{ flex: 1, paddingHorizontal: 18, paddingBottom: 28 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: palette.textPrimary }}>侧边快聊</Text>
            <Text style={{ fontSize: 12.5, color: palette.textSecondary, marginTop: 1 }}>
              已关联当前页面上下文
            </Text>
          </View>
          <Pressable
            accessibilityLabel="关闭"
            onPress={() => (ref as React.RefObject<BottomSheetModal>).current?.dismiss()}
            hitSlop={8}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>关闭</Text>
          </Pressable>
        </View>

        <BottomSheetScrollView
          style={{ flex: 1, marginTop: 10 }}
          contentContainerStyle={{ gap: 10, paddingVertical: 6 }}>
          {visible.length === 0 ? (
            <Text style={{ fontSize: 13, color: palette.textTertiary, paddingVertical: 12 }}>
              针对当前页面直接提问，回复会出现在主对话里。
            </Text>
          ) : (
            visible.map((message) => {
              const user = message.role === 'user';
              return (
                <View
                  key={message.id}
                  style={{
                    alignSelf: user ? 'flex-end' : 'flex-start',
                    maxWidth: '85%',
                    paddingVertical: 10,
                    paddingHorizontal: 13,
                    borderRadius: 16,
                    backgroundColor: user ? palette.accentPrimary : palette.bgSubtle,
                  }}>
                  <Text style={{ fontSize: 14, lineHeight: 20, color: user ? '#FFFFFF' : palette.textPrimary }}>
                    {message.text}
                  </Text>
                </View>
              );
            })
          )}
        </BottomSheetScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8 }}>
          <View style={{ flex: 1 }}>
            <BottomSheetTextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="针对当前页面直接提问..."
              placeholderTextColor={palette.textTertiary}
              returnKeyType="send"
              onSubmitEditing={send}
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
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={send}
            disabled={!draft.trim() || streaming}
            style={{
              paddingVertical: 12,
              paddingHorizontal: 18,
              borderRadius: 14,
              backgroundColor: palette.accentPrimary,
              opacity: !draft.trim() || streaming ? 0.45 : 1,
            }}>
            <Text style={{ color: '#FFFFFF', fontSize: 14.5, fontWeight: '600' }}>
              {streaming ? '…' : '发送'}
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheetModal>
  );
});
