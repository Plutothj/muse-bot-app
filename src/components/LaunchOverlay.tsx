import { MotiView } from 'moti';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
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
 * Two layers, deliberately:
 *  - the native splash (`splash-icon.png`) appears instantly, before any JS runs;
 *  - this overlay takes over the moment React mounts and drives the *same* orb
 *    through the emotion engine, so the launch animation is the product's own
 *    character rather than a static image that snaps to a different one.
 *
 * It fades out once the boot work finishes, which is why the orb is drawn at the
 * same on-screen size and position as the splash art: the hand-off is invisible.
 */

/** Matches the size ratio baked into splash-icon.png (52% of the 1024 canvas). */
const ORB_RATIO = 0.52;

export function LaunchOverlay({
  visible,
  onHidden,
}: {
  visible: boolean;
  onHidden?: () => void;
}) {
  const scheme = useColorScheme();
  const [size, setSize] = useState(0);
  const [gone, setGone] = useState(false);
  const opacity = useSharedValue(1);
  const orbScale = useSharedValue(0.94);

  // A brief breath on entry so the orb does not simply pop in.
  useEffect(() => {
    orbScale.value = withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) });
  }, [orbScale]);

  const fadeOut = useCallback(() => {
    opacity.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.quad) }, (done) => {
      if (!done) return;
      // Mounted state is cleared from JS after the animation, otherwise the
      // overlay would keep the emotion engine mounted forever.
      setTimeout(() => setGone(true), 0);
    });
  }, [opacity]);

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
      style={[StyleSheet.absoluteFill, styles.shell, { backgroundColor: scheme === 'dark' ? '#0B0C0F' : '#FFFFFF' }, shellStyle]}>
      <View
        style={styles.center}
        onLayout={(event) => {
          // Size the orb from the smaller edge so it matches the splash art on
          // any aspect ratio.
          const { width, height } = event.nativeEvent.layout;
          setSize(Math.min(width, height) * ORB_RATIO);
        }}>
        {size > 0 ? (
          <Animated.View style={orbStyle}>
            {/* 01 唤醒: the orb opens its eyes as the app comes alive, then
                settles into 02 待机放空 on its own. */}
            <MuseBall emotion="01" size={size} interactive={false} />
          </Animated.View>
        ) : null}

        <MotiView
          from={{ opacity: 0, translateY: 8 }}
          animate={{ opacity: 1, translateY: 0 }}
          transition={{ ...(MotionPresets.springSmooth as object), delay: 260 } as never}
          style={styles.captionWrap}>
          <Text style={[styles.caption, { color: scheme === 'dark' ? '#9CA3AF' : '#5B6270' }]}>
            正在准备你的助理
          </Text>
        </MotiView>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shell: { alignItems: 'center', justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 },
  captionWrap: { alignItems: 'center' },
  caption: { fontSize: 13, letterSpacing: 0.2 },
});
