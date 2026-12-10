import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
} from '@gorhom/bottom-sheet';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  PrimaryButton,
  SecondaryButton,
  Typography,
  hairline,
  sheetBackground,
  useSpecPalette,
} from '@/src/components/ui/spec';

/**
 * In-app replacement for Android's native `Alert`.
 *
 * `Alert.alert` renders a platform dialog that ignores the app's tokens and
 * looks foreign next to the Liquid Glass sheets. Every confirmation and info
 * dialog now goes through this single bottom sheet, which keeps the spec type
 * scale, radii and haptics.
 */

export type DialogAction = {
  label: string;
  tone?: 'default' | 'danger';
  onPress?: () => void;
};

export type ConfirmDialogOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** `false` renders a single acknowledge button (an info alert). */
  showCancel?: boolean;
  /** Renders a vertical action list instead of the confirm/cancel row. */
  actions?: DialogAction[];
};

type ConfirmRequest = ConfirmDialogOptions & { resolve: (confirmed: boolean) => void };

/** Set by the host mounted once at the root; null in tests / on web. */
let enqueue: ((request: ConfirmRequest) => void) | null = null;
/** Requests raised before the host's mount effect ran (e.g. a screen's first effect). */
const pendingRequests: ConfirmRequest[] = [];

function requestDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const request = { ...options, resolve };
    if (enqueue) enqueue(request);
    else pendingRequests.push(request);
  });
}

/** Resolves `true` when the confirm button was pressed. */
export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return requestDialog(options);
}

/** Single-button acknowledgement; the promise never needs to be awaited. */
export function alertDialog(
  options: Omit<ConfirmDialogOptions, 'cancelLabel' | 'destructive' | 'showCancel' | 'actions'>,
): Promise<void> {
  return requestDialog({
    ...options,
    confirmLabel: options.confirmLabel ?? '知道了',
    showCancel: false,
  }).then(() => undefined);
}

/** Vertical action list (the native `Alert` with three or more buttons). */
export function actionDialog(options: {
  title: string;
  message?: string;
  actions: DialogAction[];
}): Promise<void> {
  return requestDialog({ ...options }).then(() => undefined);
}

export function ConfirmSheetHost() {
  const palette = useSpecPalette();
  const sheetRef = useRef<BottomSheetModal>(null);
  const [current, setCurrent] = useState<ConfirmRequest | null>(null);
  const queueRef = useRef<ConfirmRequest[]>([]);
  const currentRef = useRef<ConfirmRequest | null>(null);
  const closingRef = useRef(false);

  const presentNext = useCallback(() => {
    const next = queueRef.current.shift() ?? null;
    currentRef.current = next;
    setCurrent(next);
    if (next) sheetRef.current?.present();
  }, []);

  useEffect(() => {
    const handler = (request: ConfirmRequest) => {
      if (currentRef.current) {
        queueRef.current.push(request);
        return;
      }
      currentRef.current = request;
      setCurrent(request);
      sheetRef.current?.present();
    };
    enqueue = handler;
    for (const request of pendingRequests.splice(0)) handler(request);
    return () => {
      enqueue = null;
    };
  }, []);

  const finish = useCallback((confirmed: boolean) => {
    const request = currentRef.current;
    if (!request || closingRef.current) return;
    closingRef.current = true;
    currentRef.current = null;
    request.resolve(confirmed);
    sheetRef.current?.dismiss();
  }, []);

  const handleDismiss = useCallback(() => {
    closingRef.current = false;
    // Swiped / backdrop-dismissed without a button: treat as cancel.
    const request = currentRef.current;
    if (request) {
      currentRef.current = null;
      request.resolve(false);
    }
    setCurrent(null);
    if (queueRef.current.length > 0) presentNext();
  }, [presentNext]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      enablePanDownToClose
      backgroundStyle={sheetBackground(palette)}
      handleIndicatorStyle={{ backgroundColor: palette.borderStrong, width: 38, height: 4 }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop
          {...props}
          appearsOnIndex={0}
          disappearsOnIndex={-1}
          opacity={0.44}
          pressBehavior="close"
        />
      )}
      onDismiss={handleDismiss}>
      <BottomSheetView style={{ paddingHorizontal: 18, paddingTop: 2, paddingBottom: 30, gap: 10 }}>
        <Text style={[Typography.sectionTitle, { color: palette.textPrimary }]}>
          {current?.title ?? ''}
        </Text>
        {current?.message ? (
          <Text
            selectable
            numberOfLines={16}
            style={[Typography.bodyChat, { color: palette.textSecondary }]}>
            {current.message}
          </Text>
        ) : null}
        {current?.actions?.length ? (
          <View style={{ marginTop: 6 }}>
            {current.actions.map((action, index) => (
              <Pressable
                key={action.label}
                accessibilityRole="button"
                onPress={() => {
                  finish(true);
                  action.onPress?.();
                }}
                style={{
                  paddingVertical: 14,
                  borderTopWidth: index === 0 ? 0 : hairline,
                  borderTopColor: palette.borderSubtle,
                }}>
                <Text
                  style={[
                    Typography.rowTitle,
                    {
                      color:
                        action.tone === 'danger' ? palette.statusDanger : palette.textPrimary,
                    },
                  ]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            {current?.showCancel !== false ? (
              <SecondaryButton
                label={current?.cancelLabel ?? '取消'}
                onPress={() => finish(false)}
                style={{ flex: 1 }}
              />
            ) : null}
            <PrimaryButton
              label={current?.confirmLabel ?? '确定'}
              tone={current?.destructive ? 'danger' : 'accent'}
              onPress={() => finish(true)}
              style={{ flex: 1 }}
            />
          </View>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
}
