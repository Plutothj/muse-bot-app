import LottieView from 'lottie-react-native';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { CHECK_ANIMATION, ERROR_ANIMATION } from './lottieSources';

/**
 * Micro-interaction wrapper around Lottie.
 *
 * Used where a state change deserves a beat of confirmation — an approval that
 * was just granted, a failed save. It is deliberately tiny (48-64px) and plays
 * once: Lottie's value here is the shape animation, not decoration, and a
 * looping animation next to a button reads as "still loading".
 *
 * On web Lottie needs a DOM canvas; the component degrades to nothing rather
 * than rendering an empty box.
 */
export type ConfirmationKind = 'success' | 'error';

export function ConfirmationMark({
  kind,
  size = 52,
  /** Tints the stroke; pass white when drawn on a filled button. */
  color = '#FFFFFF',
  loop = false,
  onFinish,
}: {
  kind: ConfirmationKind;
  size?: number;
  color?: string;
  loop?: boolean;
  onFinish?: () => void;
}) {
  const ref = useRef<LottieView>(null);

  useEffect(() => {
    // `play()` from the start every time the semantic state changes; otherwise a
    // reused instance would keep its previous progress.
    ref.current?.play(0, kind === 'success' ? 36 : 42);
  }, [kind]);

  if (Platform.OS === 'web') return null;

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <LottieView
        ref={ref}
        source={kind === 'success' ? CHECK_ANIMATION : ERROR_ANIMATION}
        style={StyleSheet.absoluteFill}
        autoPlay
        loop={loop}
        // Lottie layers are authored white; the colour is applied by the
        // component's own tint so callers do not need separate assets.
        colorFilters={[
          { keypath: 'check', color },
          { keypath: 'cross', color },
          { keypath: 'ring', color },
        ]}
        onAnimationFinish={onFinish}
        resizeMode="contain"
        renderMode="SOFTWARE"
      />
    </View>
  );
}
