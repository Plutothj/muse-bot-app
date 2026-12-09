import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Check, X } from 'lucide-react-native';
import { AnimatePresence, MotiView } from 'moti';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFlatPalette } from '@/src/theme/flat';

/**
 * In-app Liquid Glass banner.
 *
 * The spec's rule is that a notification should become a banner *inside* the app
 * rather than a system heads-up while the user is already looking at it. This is
 * that surface: frosted, top-anchored, auto-dismissing, with an optional action.
 *
 * Kept intentionally imperative (`showBanner(...)`) instead of context-based:
 * callers are event handlers and service code, and threading a provider through
 * every one of them for a transient toast would be worse than a module-level
 * queue.
 */
export type BannerTone = 'info' | 'success' | 'warning';

export type BannerRequest = {
  title: string;
  body?: string;
  tone?: BannerTone;
  /** Primary action, e.g. 撤销. */
  action?: { label: string; onPress: () => void };
  /** Milliseconds; approvals stay longer than a confirmation. */
  durationMs?: number;
};

type Queued = BannerRequest & { id: string };

let listeners = new Set<(request: Queued | null) => void>();
let current: Queued | null = null;

/** Shows a banner, replacing any visible one. */
export function showBanner(request: BannerRequest): void {
  const next: Queued = { ...request, id: `banner-${Date.now()}` };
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
    const duration = request.durationMs ?? 3800;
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
              intensity={60}
              tint="light"
              style={[
                styles.banner,
                { borderColor: palette.border, backgroundColor: palette.glassFill },
              ]}>
              <View style={[styles.accent, { backgroundColor: toneColor }]} />
              <View style={styles.body}>
                <Text
                  numberOfLines={1}
                  style={[styles.title, { color: palette.text }]}>
                  {request.title}
                </Text>
                {request.body ? (
                  <Text
                    numberOfLines={2}
                    style={[styles.bodyText, { color: palette.textSecondary }]}>
                    {request.body}
                  </Text>
                ) : null}
              </View>
              {request.action ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    request.action?.onPress();
                    dismiss();
                  }}
                  style={[styles.action, { backgroundColor: palette.primarySoft }]}>
                  <Check size={12} color={palette.primary} />
                  <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>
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
    gap: 10,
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
