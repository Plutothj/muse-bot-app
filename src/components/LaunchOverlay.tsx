import {
  Canvas,
  Circle,
  Group,
  Oval,
  RadialGradient,
  RoundedRect,
  Shadow,
  vec,
} from '@shopify/react-native-skia';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, useColorScheme, View } from 'react-native';
import Reanimated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

/**
 * Apple-style launch overlay that masks hydration between the native Android 12
 * splash screen and the mounted chat workspace.
 *
 * Uses a pure solid #FFFFFF / #000000 canvas (no BlurView / dimezisBlurView bitmap
 * card and no flat pastel wash blobs) and renders a hardware-accelerated optical
 * Skia orb matching assets/images/splash-icon.png so the transition feels crisp
 * and seamless at any DPI.
 */

const ORB_DIAMETER = 108;
const ORB_RADIUS = ORB_DIAMETER / 2;
const CANVAS_SIZE = 168;
const CENTER = CANVAS_SIZE / 2;

export function LaunchOverlay({
  visible,
  onHidden,
}: {
  visible: boolean;
  onHidden?: () => void;
}) {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  const [gone, setGone] = useState(false);

  const opacity = useSharedValue(1);
  const orbScale = useSharedValue(0.95);
  const breath = useSharedValue(1);

  useEffect(() => {
    orbScale.value = withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) });
    breath.value = withRepeat(
      withSequence(
        withTiming(1.022, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      true,
    );
  }, [breath, orbScale]);

  const finishHide = useCallback(() => {
    setGone(true);
    onHidden?.();
  }, [onHidden]);

  useEffect(() => {
    if (visible) {
      setGone(false);
      opacity.value = withTiming(1, { duration: 180 });
      return;
    }
    opacity.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.quad) }, (done) => {
      if (done) {
        runOnJS(finishHide)();
      }
    });
  }, [finishHide, opacity, visible]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const heroStyle = useAnimatedStyle(() => ({
    transform: [{ scale: orbScale.value * breath.value }],
  }));

  if (gone && !visible) return null;

  const bgColor = isDark ? '#000000' : '#FFFFFF';
  const titleColor = isDark ? '#F5F5F7' : '#1D1D1F';
  const subtitleColor = isDark ? 'rgba(245, 245, 247, 0.56)' : 'rgba(29, 29, 31, 0.52)';
  const haloColor = isDark ? 'rgba(38, 132, 255, 0.34)' : 'rgba(26, 121, 245, 0.22)';
  const rimColor = isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.48)';

  const eyeW = ORB_RADIUS * 0.145;
  const eyeH = ORB_RADIUS * 0.31;
  const eyeOffset = ORB_RADIUS * 0.23;

  return (
    <Reanimated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[styles.overlay, { backgroundColor: bgColor }, containerStyle]}>
      <Reanimated.View style={[styles.centerBlock, heroStyle]}>
        {Platform.OS === 'web' ? (
          <View
            style={[
              styles.webFallbackOrb,
              {
                shadowColor: '#1A79F5',
                backgroundColor: '#1A79F5',
              },
            ]}
          />
        ) : (
          <Canvas style={styles.canvas}>
            {/* Subtle ambient studio shadow halo */}
            <Group>
              <Circle cx={CENTER} cy={CENTER} r={ORB_RADIUS} color="#1A79F5">
                <Shadow dx={0} dy={10} blur={22} color={haloColor} />
                <RadialGradient
                  c={vec(CENTER - ORB_RADIUS * 0.34, CENTER - ORB_RADIUS * 0.42)}
                  r={ORB_RADIUS * 1.38}
                  colors={['#A5E0FF', '#4AA8FF', '#1A79F5', '#0B4FD1']}
                  positions={[0, 0.28, 0.68, 1]}
                />
              </Circle>

              {/* Soft optical specular catchlight */}
              <Oval
                x={CENTER - ORB_RADIUS * 0.56}
                y={CENTER - ORB_RADIUS * 0.6}
                width={ORB_RADIUS * 0.58}
                height={ORB_RADIUS * 0.36}>
                <RadialGradient
                  c={vec(CENTER - ORB_RADIUS * 0.28, CENTER - ORB_RADIUS * 0.42)}
                  r={ORB_RADIUS * 0.32}
                  colors={['rgba(255,255,255,0.56)', 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0)']}
                  positions={[0, 0.55, 1]}
                />
              </Oval>

              {/* Crisp 1px optical rim */}
              <Circle
                cx={CENTER}
                cy={CENTER}
                r={ORB_RADIUS - 0.6}
                style="stroke"
                strokeWidth={1.1}
                color={rimColor}
              />

              {/* Calm minimalist pill eyes */}
              <RoundedRect
                x={CENTER - eyeOffset - eyeW / 2}
                y={CENTER - eyeH / 2}
                width={eyeW}
                height={eyeH}
                r={eyeW / 2}
                color="rgba(255, 255, 255, 0.96)"
              />
              <RoundedRect
                x={CENTER + eyeOffset - eyeW / 2}
                y={CENTER - eyeH / 2}
                width={eyeW}
                height={eyeH}
                r={eyeW / 2}
                color="rgba(255, 255, 255, 0.96)"
              />
            </Group>
          </Canvas>
        )}

        <View style={styles.wordmarkBlock}>
          <Text style={[styles.wordmark, { color: titleColor }]}>Muse</Text>
          <Text style={[styles.subtitle, { color: subtitleColor }]}>你的个人智能助理</Text>
        </View>
      </Reanimated.View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
  },
  centerBlock: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvas: {
    width: CANVAS_SIZE,
    height: CANVAS_SIZE,
  },
  webFallbackOrb: {
    width: ORB_DIAMETER,
    height: ORB_DIAMETER,
    borderRadius: ORB_RADIUS,
    marginVertical: (CANVAS_SIZE - ORB_DIAMETER) / 2,
  },
  wordmarkBlock: {
    alignItems: 'center',
    marginTop: 2,
    gap: 4,
  },
  wordmark: {
    fontSize: 28,
    fontWeight: '600',
    letterSpacing: -0.6,
  },
  subtitle: {
    fontSize: 13.5,
    fontWeight: '400',
    letterSpacing: 0.4,
  },
});
