import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Check, X } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColorScheme } from '@/components/useColorScheme';
import { useFlatPalette } from '@/src/theme/flat';

/**
 * In-app Liquid Glass banner.
 *
 * The spec's rule is that a notification should become a banner *inside* the app
 * rather than a system heads-up while the user is already looking at it. This is
 * that surface: frosted, top-anchored, auto-dismissing, with primary/secondary
 * actions and full Light/Dark adaptive tint.
 */
export type BannerTone = 'info' | 'success' | 'warning';

export type BannerRequest = {
  title: string;
  body?: string;
  tone?: BannerTone;
  /** Optional tap handler on the banner body (e.g. jump to chat / approval). */
  onPress?: () => void;
  /** Primary action, e.g. 批准 / 查看 / 撤销. */
  action?: { label: string; onPress: () => void };
  /** Secondary action, e.g. 拒绝. */
  secondaryAction?: { label: string; onPress: () => void };
  /** Milliseconds; approvals stay longer than a confirmation. */
  durationMs?: number;
};

type Queued = BannerRequest & { id: string };

const listeners = new Set<(request: Queued | null) => void>();
let current: Queued | null = null;

/** Shows a banner, replacing any visible one. */
export function showBanner(request: BannerRequest): void {
  const next: Queued = { ...request, id: `banner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
  current = next;
  for (const listener of listeners) listener(next);
}

/** Hides the banner if one is visible. */
export function hideBanner(): void {
  current = null;
  for (const listener of listeners) listener(null);
}

/**
 * Mounts the banner surface. One instance lives in the root layout so it draws
 * above every screen.
 */
export function InAppBanner() {
  const insets = useSafeAreaInsets();
  const palette = useFlatPalette();
  const scheme = useColorScheme();
  const [request, setRequest] = useState<Queued | null>(current);

  const dismiss = useCallback(() => {
    setRequest(null);
    current = null;
  }, []);

  useEffect(() => {
    const listener = (next: Queued | null) => setRequest(next);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!request) return;
    const duration = request.durationMs ?? 4200;
    const timer = setTimeout(dismiss, duration);
    return () => clearTimeout(timer);
  }, [request, dismiss]);

  const toneColor =
    request?.tone === 'success'
      ? palette.success
      : request?.tone === 'warning'
        ? palette.warning
        : palette.primary;

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { top: insets.top + 6 }]}>
      <AnimatePresence>
        {request ? (
          <MotiView
            key={request.id}
            from={{ opacity: 0, translateY: -18, scale: 0.97 }}
            animate={{ opacity: 1, translateY: 0, scale: 1 }}
            exit={{ opacity: 0, translateY: -14, scale: 0.98 }}
            transition={{ type: 'timing', duration: 180 } as never}
            style={styles.wrap}>
            <BlurView
              intensity={65}
              tint={scheme === 'dark' ? 'dark' : 'light'}
              style={[
                styles.banner,
                { borderColor: palette.border, backgroundColor: palette.glassFill },
              ]}>
              <View style={[styles.accent, { backgroundColor: toneColor }]} />
              <Pressable
                style={styles.body}
                onPress={() => {
                  if (!request.onPress) return;
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  request.onPress();
                  dismiss();
                }}>
                <Text numberOfLines={1} style={[styles.title, { color: palette.text }]}>
                  {request.title}
                </Text>
                {request.body ? (
                  <Text numberOfLines={2} style={[styles.bodyText, { color: palette.textSecondary }]}>
                    {request.body}
                  </Text>
                ) : null}
              </Pressable>
              {request.secondaryAction ? (
                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    request.secondaryAction?.onPress();
                    dismiss();
                  }}
                  style={[styles.secondaryAction, { backgroundColor: palette.surfaceAlt }]}>
                  <Text style={{ color: palette.textSecondary, fontSize: 12, fontWeight: '600' }}>
                    {request.secondaryAction.label}
                  </Text>
                </Pressable>
              ) : null}
              {request.action ? (
                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    request.action?.onPress();
                    dismiss();
                  }}
                  style={[
                    styles.action,
                    {
                      backgroundColor:
                        request.tone === 'warning' ? palette.warningSoft : palette.primarySoft,
                    },
                  ]}>
                  <Check
                    size={12}
                    color={request.tone === 'warning' ? palette.warning : palette.primary}
                  />
                  <Text
                    style={{
                      color: request.tone === 'warning' ? palette.warning : palette.primary,
                      fontSize: 12,
                      fontWeight: '600',
                    }}>
                    {request.action.label}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable hitSlop={8} onPress={dismiss} style={styles.close}>
                <X size={13} color={palette.textTertiary} />
              </Pressable>
            </BlurView>
          </MotiView>
        ) : null}
      </AnimatePresence>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 12 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  accent: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  body: { flex: 1, gap: 2 },
  title: { fontSize: 13.5, fontWeight: '600' },
  bodyText: { fontSize: 12, lineHeight: 16 },
  secondaryAction: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  close: { padding: 4 },
});
