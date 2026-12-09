import { BlurView } from 'expo-blur';
import { MotiView } from 'moti';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { MuseBall } from '@/src/components/museBall/MuseBall';
import { useColorScheme } from '@/components/useColorScheme';
import { MotionPresets } from '@/src/theme/motion';

/**
 * Launch screen shown while the JS bundle boots.
 *
 * The orb is deliberately huge — 80% of the screen width — because a launch
 * screen has exactly one job: make the product's character the first thing you
 * see. A small orb floating in whitespace reads as a placeholder.
 *
 * It sits on a pale blue frosted panel rather than flat white, so the launch
 * state has depth instead of looking like an empty screen that is still loading.
 */

/** Orb diameter as a fraction of screen width. */
const ORB_WIDTH_RATIO = 0.8;

export function LaunchOverlay({
  visible,
  onHidden,
}: {
  visible: boolean;
  onHidden?: () => void;
}) {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  const [orbSize, setOrbSize] = useState(0);
  const [gone, setGone] = useState(false);
  const opacity = useSharedValue(1);
  const orbScale = useSharedValue(0.9);

  // Orb settles in rather than popping, so the first frame feels intentional.
  useEffect(() => {
    orbScale.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) });
  }, [orbScale]);

  /** Runs on the JS thread once the fade animation finishes on the UI thread. */
  const handleFaded = useCallback(() => setGone(true), []);

  const fadeOut = useCallback(() => {
    opacity.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.quad) }, (done) => {
      if (!done) return;
      // The completion callback runs on the **UI thread**, so React state cannot
      // be touched here — calling setState directly throws
      // "Tried to synchronously call a Remote Function ... dispatchSetState on
      // the UI Runtime" and leaves the app on a blank screen. Hop back first.
      runOnJS(handleFaded)();
    });
  }, [opacity, handleFaded]);

  useEffect(() => {
    if (!visible) fadeOut();
  }, [visible, fadeOut]);

  useEffect(() => {
    if (!gone) return;
    onHidden?.();
  }, [gone, onHidden]);

  const shellStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: orbScale.value }] }));

  if (gone) return null;

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[
        StyleSheet.absoluteFill,
        styles.shell,
        { backgroundColor: isDark ? '#0B0C0F' : '#F2F7FF' },
        shellStyle,
      ]}>
      {/* Pale blue wash behind the glass so the frost has something to sample.
          Two soft spheres at opposite corners give the blur a gradient to work
          with; a flat tint would blur to a flat rectangle. */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={[styles.wash, styles.washTop, { backgroundColor: isDark ? '#1E3A8A' : '#BFDBFE' }]} />
        <View style={[styles.wash, styles.washBottom, { backgroundColor: isDark ? '#1E40AF' : '#DBEAFE' }]} />
      </View>

      <View
        style={styles.center}
        onLayout={(event) => {
          // Width, not the smaller edge: the orb should feel oversized, and on a
          // tall phone the width is the binding constraint anyway.
          const { width } = event.nativeEvent.layout;
          setOrbSize(width * ORB_WIDTH_RATIO);
        }}>
        {/* Frosted panel. `blurMethod` is required on Android — without it
            expo-blur renders a flat translucent rectangle instead of blurring. */}
        <View
          style={[
            styles.glass,
            {
              borderColor: isDark ? 'rgba(147,197,253,0.28)' : 'rgba(37,99,235,0.14)',
              backgroundColor: isDark ? 'rgba(30,58,138,0.28)' : 'rgba(255,255,255,0.42)',
            },
          ]}>
          <BlurView
            intensity={70}
            tint={isDark ? 'dark' : 'light'}
            blurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
            style={StyleSheet.absoluteFill}
          />
          {/* Rim highlight over the blur, so the panel edge stays crisp. */}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.glassRim,
              { borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.65)' },
            ]}
          />

          <View style={styles.orbWrap}>
            {orbSize > 0 ? (
              <Animated.View style={orbStyle}>
                {/* 01 唤醒: the orb opens its eyes as the app comes alive. */}
                <MuseBall emotion="01" size={orbSize} interactive={false} />
              </Animated.View>
            ) : null}
          </View>

          <MotiView
            from={{ opacity: 0, translateY: 10 }}
            animate={{ opacity: 1, translateY: 0 }}
            transition={{ ...(MotionPresets.springSmooth as object), delay: 240 } as never}
            style={styles.captionWrap}>
            <Text style={[styles.caption, { color: isDark ? '#BFDBFE' : '#1E3A8A' }]}>
              正在准备你的助理
            </Text>
          </MotiView>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shell: { alignItems: 'center', justifyContent: 'center' },
  wash: { position: 'absolute', width: 420, height: 420, borderRadius: 210 },
  washTop: { top: -140, right: -120, opacity: 0.9 },
  washBottom: { bottom: -160, left: -130, opacity: 0.75 },
  center: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  glass: {
    width: '100%',
    borderRadius: 36,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingVertical: 28,
    alignItems: 'center',
    gap: 10,
  },
  glassRim: { borderRadius: 36, borderWidth: StyleSheet.hairlineWidth },
  orbWrap: { alignItems: 'center', justifyContent: 'center' },
  captionWrap: { alignItems: 'center', paddingBottom: 4 },
  caption: { fontSize: 13.5, letterSpacing: 0.3, fontWeight: '500' },
});
