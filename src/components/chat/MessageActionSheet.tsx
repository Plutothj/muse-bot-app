import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Pressable, Text, View } from 'react-native';

import { hairline, sheetBackground, useSpecPalette } from '@/src/components/ui/spec';

/**
 * 消息长按菜单 — text rows only, one hairline between actions, destructive last.
 *
 * A bottom sheet rather than the platform popover: the actions sit under the
 * thumb and the destructive row can be styled with the app's own danger token.
 */

export type MessageActionSheetHandle = {
  open: (payload: {
    messageId: string;
    role: 'user' | 'agent';
    text: string;
    canQuote: boolean;
    canDelete: boolean;
  }) => void;
};

type MessageActionContextValue = {
  open: (payload: Parameters<MessageActionSheetHandle['open']>[0]) => void;
};

const MessageActionContext = createContext<MessageActionContextValue | null>(null);

export function useMessageActions(): MessageActionContextValue | null {
  return useContext(MessageActionContext);
}

type SheetPayload = {
  messageId: string;
  role: 'user' | 'agent';
  text: string;
  canQuote: boolean;
  canDelete: boolean;
};

type Row = {
  key: string;
  label: string;
  destructive?: boolean;
  run: () => void;
};

export const MessageActionSheet = forwardRef<
  MessageActionSheetHandle,
  {
    onDelete?: (id: string) => void;
    onQuote?: (payload: { id: string; role: 'user' | 'agent'; text: string }) => void;
  }
>(function MessageActionSheet({ onDelete, onQuote }, ref) {
  const palette = useSpecPalette();
  const sheetRef = useRef<BottomSheetModal>(null);
  const [payload, setPayload] = useState<SheetPayload | null>(null);
  const [copied, setCopied] = useState(false);
  /** First tap on 删除 flips the row to a confirmation label. */
  const [confirmDelete, setConfirmDelete] = useState(false);

  useImperativeHandle(ref, () => ({
    open: (next) => {
      setCopied(false);
      setConfirmDelete(false);
      setPayload(next);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      sheetRef.current?.present();
    },
  }));

  const close = useCallback(() => sheetRef.current?.dismiss(), []);

  const rows: Row[] = [];
  if (payload) {
    rows.push({
      key: 'copy',
      label: copied ? '已复制' : '复制全文',
      run: () => {
        void Clipboard.setStringAsync(payload.text);
        setCopied(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setTimeout(close, 420);
      },
    });
    if (payload.canQuote && onQuote) {
      rows.push({
        key: 'quote',
        label: '引用回复',
        run: () => {
          onQuote({ id: payload.messageId, role: payload.role, text: payload.text });
          close();
        },
      });
    }
    if (payload.canDelete && onDelete) {
      rows.push({
        key: 'delete',
        label: confirmDelete ? '确认删除？' : '删除这条消息',
        destructive: true,
        run: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          // Two-step in place rather than stacking a system Alert on top of the
          // sheet: that produced two dialog styles in a row.
          if (!confirmDelete) {
            setConfirmDelete(true);
            return;
          }
          onDelete(payload.messageId);
          close();
        },
      });
    }
  }

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      enablePanDownToClose
      backgroundStyle={sheetBackground(palette)}
      handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.44} pressBehavior="close" />
      )}>
      <BottomSheetView style={{ paddingHorizontal: 18, paddingTop: 2, paddingBottom: 28 }}>
        <Text style={{ fontSize: 13, color: palette.textSecondary, marginBottom: 6 }}>消息操作</Text>

        {rows.map((row, index) => (
          <Pressable
            key={row.key}
            onPress={row.run}
            style={{
              paddingVertical: 13,
              borderBottomWidth: index === rows.length - 1 ? 0 : hairline,
              borderBottomColor: palette.borderSubtle,
            }}>
            <Text
              style={{
                fontSize: 14.5,
                fontWeight: '500',
                color: row.destructive ? palette.statusDanger : palette.textPrimary,
              }}>
              {row.label}
            </Text>
          </Pressable>
        ))}

        {payload?.text ? (
          <Text
            numberOfLines={2}
            style={{ fontSize: 12.5, color: palette.textTertiary, marginTop: 10 }}>
            {payload.text.replace(/\s+/g, ' ').trim()}
          </Text>
        ) : null}
      </BottomSheetView>
    </BottomSheetModal>
  );
});

/**
 * Mounts the single sheet and exposes `open` to every bubble via context.
 */
export function MessageActionProvider({
  onDelete,
  onQuote,
  children,
}: {
  onDelete?: (id: string) => void;
  onQuote?: (payload: { id: string; role: 'user' | 'agent'; text: string }) => void;
  children: React.ReactNode;
}) {
  const handleRef = useRef<MessageActionSheetHandle>(null);

  const open = useCallback<MessageActionContextValue['open']>(
    (payload) => handleRef.current?.open(payload),
    [],
  );

  return (
    <MessageActionContext.Provider value={{ open }}>
      {children}
      <MessageActionSheet ref={handleRef} onDelete={onDelete} onQuote={onQuote} />
    </MessageActionContext.Provider>
  );
}
