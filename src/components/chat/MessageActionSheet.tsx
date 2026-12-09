import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Check, Copy, Quote, Trash2 } from 'lucide-react-native';
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { BodyText } from '@/src/theme/surfaces';

/**
 * Long-press actions for a message bubble.
 *
 * This used to be `@react-native-menu/menu`, which raises Android's own
 * anchored popover — a floating card in the platform's list style with
 * framework icons. Inside a fully custom chat surface it read as a foreign
 * element, which is why it looked so out of place.
 *
 * A bottom sheet puts the actions under the thumb, uses the same tokens as
 * every other surface (hairline separators, no elevation, 18px radii), and can
 * style the destructive action the platform menu never let us control.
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

/**
 * One sheet for the whole transcript.
 *
 * A sheet per bubble would mean dozens of mounted `BottomSheetModal`s holding
 * separate gestures and snap animations. The provider mounts a single instance
 * and every bubble opens it with its own payload.
 */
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
  icon: typeof Copy;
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
  const palette: FlatColorScheme = useFlatPalette();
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
      label: copied ? '已复制' : '复制文字',
      icon: copied ? Check : Copy,
      run: () => {
        void Clipboard.setStringAsync(payload.text);
        setCopied(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        // Leave the sheet open briefly so the state change is visible, then
        // dismiss — closing instantly makes the tap feel unacknowledged.
        setTimeout(close, 420);
      },
    });
    if (payload.canQuote && onQuote) {
      rows.push({
        key: 'quote',
        label: '引用回复',
        icon: Quote,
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
        icon: Trash2,
        destructive: true,
        run: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          // Two-step in place rather than stacking a system Alert on top of the
          // sheet: that produced two different dialog styles in a row, which is
          // exactly the mismatch this sheet exists to remove.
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
      // Content-sized: the row count varies between one and three, so a
      // percentage snap would leave dead space under the buttons.
      enableDynamicSizing
      enablePanDownToClose
      backgroundStyle={{ backgroundColor: palette.surface }}
      handleIndicatorStyle={{ backgroundColor: palette.textTertiary, width: 36 }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop
          {...props}
          appearsOnIndex={0}
          disappearsOnIndex={-1}
          opacity={0.32}
          pressBehavior="close"
        />
      )}>
      <BottomSheetView style={styles.content}>
        {payload ? (
          <Text style={[styles.preview, { color: palette.textTertiary }]} numberOfLines={2}>
            {payload.text.replace(/\s+/g, ' ').trim() || '（无文字内容）'}
          </Text>
        ) : null}

        <View style={[styles.group, { borderColor: palette.border, backgroundColor: palette.canvas }]}>
          {rows.map((row, index) => (
            <Pressable
              key={row.key}
              onPress={row.run}
              android_ripple={{ color: palette.surfaceAlt }}
              style={[
                styles.row,
                index > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: palette.border,
                },
              ]}>
              <row.icon
                size={18}
                color={row.destructive ? palette.danger : palette.textSecondary}
                strokeWidth={1.8}
              />
              <Text
                style={[
                  styles.rowLabel,
                  { color: row.destructive ? palette.danger : palette.text },
                ]}>
                {row.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          onPress={close}
          android_ripple={{ color: palette.surfaceAlt }}
          style={[styles.cancel, { backgroundColor: palette.surfaceAlt }]}>
          <Text style={[styles.cancelLabel, { color: palette.textSecondary }]}>取消</Text>
        </Pressable>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

/**
 * Mounts the single sheet and exposes `open` to every bubble via context.
 *
 * `onDelete` / `onQuote` come from the screen, so the sheet stays free of store
 * access and the same component can serve any transcript.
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

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 28, gap: 14 },
  preview: {
    ...BodyText,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
  group: {
    borderRadius: FlatRadii.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    minHeight: 52,
  },
  rowLabel: { fontSize: 15.5, fontWeight: '500' },
  cancel: {
    minHeight: 50,
    borderRadius: FlatRadii.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLabel: { fontSize: 15.5, fontWeight: '600' },
});
