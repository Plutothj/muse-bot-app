import { BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet';
import { Plus } from 'lucide-react-native';
import { forwardRef } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Colors } from '@/src/theme/tokens';

const sideChats = [
  { id: 'side-trip', title: '规划日本旅行', preview: '比价完成，等待你确认酒店' },
  { id: 'side-expense', title: '整理月度报销', preview: '已归集 12 张票据' },
];

export const SideChatSheet = forwardRef<BottomSheetModal>(function SideChatSheet(_props, ref) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const addMessage = useMuseStore((s) => s.addMessage);

  return (
    <BottomSheetModal ref={ref} snapPoints={['55%']} backgroundStyle={{ backgroundColor: palette.bgCanvas }}>
      <BottomSheetView style={{ flex: 1, padding: 16, gap: 10 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: palette.textPrimary }}>对话</Text>
        {[
          { id: 'main', title: '主对话', preview: '持续记忆 · 永不删除' },
          ...sideChats,
        ].map((thread) => {
          const active = activeThreadId === thread.id;
          return (
            <Pressable
              key={thread.id}
              onPress={() => {
                setActiveThread(thread.id);
                (ref as React.RefObject<BottomSheetModal>).current?.dismiss();
              }}
              style={{
                backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                borderRadius: 16,
                padding: 14,
                gap: 4,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {thread.id !== 'main' && (
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette.statusRunning }} />
                )}
                <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>{thread.title}</Text>
              </View>
              <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{thread.preview}</Text>
            </Pressable>
          );
        })}
        <Button
          variant="secondary"
          onPress={() => {
            const id = `side-${Date.now()}`;
            setActiveThread(id);
            addMessage({
              id: `${id}-system`,
              threadId: id,
              role: 'system',
              kind: 'text',
              content: '已创建侧边对话，共享你的全局记忆。',
              createdAt: new Date().toISOString(),
            });
            (ref as React.RefObject<BottomSheetModal>).current?.dismiss();
          }}>
          <Plus size={16} className="text-foreground" />
          <Text>新建侧边对话</Text>
        </Button>
        <Text style={{ color: palette.textTertiary, fontSize: 11, textAlign: 'center' }}>
          侧边对话共享你的全局记忆
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
});
