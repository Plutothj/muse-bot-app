import { mapPoint3d, processTransform3d } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Typography, useSpecPalette } from '@/src/components/ui/spec';
import type { MemoryNode } from '@/src/services/memoryGraphModel';
import { buildMemoryWords, type MemoryWord } from '@/src/services/memoryWordCloud';

type Projection = {
  matrix: SharedValue<ReturnType<typeof processTransform3d>>;
  zoom: SharedValue<number>;
  floating: SharedValue<number>;
  width: number;
  height: number;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function stopCloudMotion(orbit: SharedValue<number>, floating: SharedValue<number>) {
  'worklet';
  cancelAnimation(orbit);
  cancelAnimation(floating);
}

function startCloudMotion(orbit: SharedValue<number>, floating: SharedValue<number>, enabled: SharedValue<boolean>, delay = 0) {
  'worklet';
  if (!enabled.value) return;
  stopCloudMotion(orbit, floating);
  orbit.value = withDelay(delay, withRepeat(withTiming(orbit.value + Math.PI * 2, { duration: 90000, easing: Easing.linear }), -1, false));
  floating.value = withDelay(delay, withRepeat(withTiming(floating.value + Math.PI * 2, { duration: 18000, easing: Easing.linear }), -1, false));
}

function CloudWord({ word, projection, onSelect }: {
  word: MemoryWord;
  projection: Projection;
  onSelect: (node: MemoryNode) => void;
}) {
  const palette = useSpecPalette();
  const boxWidth = useSharedValue(100);
  const boxHeight = useSharedValue(44);
  const [pointX, pointY, pointZ] = word.point;
  const position = useDerivedValue(() => {
    const radius = projection.width * 0.29;
    const point = mapPoint3d(projection.matrix.value, [
      pointX * radius,
      pointY * projection.height * 0.31,
      pointZ * radius,
    ]);
    return { x: point[0], y: point[1], depth: Math.max(-1, Math.min(1, point[2] / radius)) };
  });
  const style = useAnimatedStyle(() => ({
    opacity: 0.42 + (position.value.depth + 1) * 0.29,
    zIndex: Math.round((position.value.depth + 1) * 50) + 1,
    transform: [
      { translateX: projection.width / 2 + position.value.x * projection.zoom.value - boxWidth.value / 2 },
      { translateY: projection.height / 2 + position.value.y * projection.zoom.value - boxHeight.value / 2 + Math.sin(projection.floating.value + pointX + pointY * 2) * 3 },
      { scale: (0.88 + position.value.depth * 0.24) * projection.zoom.value },
    ],
  }));
  const textStyle = useAnimatedStyle(() => ({
    color: interpolateColor(position.value.depth, [-1, 0.15, 1], [palette.textSecondary, palette.textPrimary, palette.accentPrimary]),
  }));

  return (
    <AnimatedPressable
      testID={`memory-cloud-word-${word.node.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${word.node.title}，${word.node.body}，查看记忆`}
      onLayout={(event) => {
        boxWidth.value = event.nativeEvent.layout.width;
        boxHeight.value = event.nativeEvent.layout.height;
      }}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onSelect(word.node);
      }}
      style={[
        { position: 'absolute', left: 0, top: 0, minWidth: 44, minHeight: 44, maxWidth: 170, paddingHorizontal: 6, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
        style,
      ]}>
      <Animated.Text numberOfLines={1} style={[Typography.sectionTitle, textStyle]}>{word.label}</Animated.Text>
    </AnimatedPressable>
  );
}

export function MemoryWordCloud({ nodes, offset, onSelect, onInteractionChange, paused = false }: {
  nodes: MemoryNode[];
  offset: number;
  onSelect: (node: MemoryNode) => void;
  onInteractionChange: (active: boolean) => void;
  paused?: boolean;
}) {
  const palette = useSpecPalette();
  const reducedMotion = useReducedMotion();
  const [width, setWidth] = useState(320);
  const height = Math.max(280, Math.min(340, width * 0.9));
  const words = useMemo(() => buildMemoryWords(nodes, offset), [nodes, offset]);
  const yaw = useSharedValue(0.15);
  const pitch = useSharedValue(-0.15);
  const zoom = useSharedValue(1);
  const orbit = useSharedValue(0);
  const floating = useSharedValue(0);
  const motionEnabled = useSharedValue(false);
  const touchActive = useSharedValue(false);
  const startYaw = useSharedValue(0);
  const startPitch = useSharedValue(0);
  const startZoom = useSharedValue(1);
  const panActive = useSharedValue(false);
  const pinchActive = useSharedValue(false);
  const matrix = useDerivedValue(() => processTransform3d([
    { perspective: width * 2.5 },
    { rotateX: pitch.value },
    { rotateY: yaw.value + orbit.value },
  ]));
  const projection: Projection = { matrix, zoom, floating, width, height };

  useEffect(() => {
    const updateMotion = (state: string | null | undefined) => {
      motionEnabled.value = !reducedMotion && !paused && state === 'active';
      if (motionEnabled.value && !touchActive.value && !panActive.value && !pinchActive.value) {
        startCloudMotion(orbit, floating, motionEnabled);
      } else {
        stopCloudMotion(orbit, floating);
      }
      if (state !== 'active') {
        touchActive.value = false;
        panActive.value = false;
        pinchActive.value = false;
        onInteractionChange(false);
      }
    };
    updateMotion(AppState.currentState);
    const subscription = AppState.addEventListener('change', updateMotion);
    return () => {
      motionEnabled.value = false;
      stopCloudMotion(orbit, floating);
      subscription.remove();
      onInteractionChange(false);
    };
  }, [floating, motionEnabled, onInteractionChange, orbit, panActive, paused, pinchActive, reducedMotion, touchActive]);

  const selectNearest = (x: number, y: number) => {
    let best = -1;
    let bestDistance = 46 * 46;
    const radius = width * 0.29;
    words.forEach((word, index) => {
      const point = mapPoint3d(matrix.value, [
        word.point[0] * radius,
        word.point[1] * height * 0.31,
        word.point[2] * radius,
      ]);
      const dx = width / 2 + point[0] * zoom.value - x;
      const dy = height / 2 + point[1] * zoom.value - y;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    if (best >= 0) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onSelect(words[best].node);
    }
  };
  const tap = Gesture.Tap().maxDistance(10)
    .onTouchesDown(() => { touchActive.value = true; stopCloudMotion(orbit, floating); })
    .onEnd((event, success) => {
      if (!success) return;
      runOnJS(selectNearest)(event.x, event.y);
      startCloudMotion(orbit, floating, motionEnabled, 1400);
    });
  const pan = Gesture.Pan().minDistance(6).maxPointers(1)
    .onTouchesDown(() => { touchActive.value = true; stopCloudMotion(orbit, floating); })
    .onStart(() => {
      panActive.value = true;
      startYaw.value = yaw.value;
      startPitch.value = pitch.value;
      runOnJS(onInteractionChange)(true);
    })
    .onUpdate((event) => {
      yaw.value = startYaw.value + event.translationX / width * 2.6;
      pitch.value = Math.max(-1.2, Math.min(1.2, startPitch.value - event.translationY / height * 2.2));
    })
    .onFinalize(() => {
      panActive.value = false;
      touchActive.value = pinchActive.value;
      runOnJS(onInteractionChange)(pinchActive.value);
      if (!pinchActive.value) startCloudMotion(orbit, floating, motionEnabled, 1400);
    });
  const pinch = Gesture.Pinch()
    .onTouchesDown(() => { touchActive.value = true; stopCloudMotion(orbit, floating); })
    .onStart(() => {
      pinchActive.value = true;
      startZoom.value = zoom.value;
      runOnJS(onInteractionChange)(true);
    })
    .onUpdate((event) => { zoom.value = Math.max(0.75, Math.min(1.4, startZoom.value * event.scale)); })
    .onFinalize(() => {
      pinchActive.value = false;
      touchActive.value = panActive.value;
      runOnJS(onInteractionChange)(panActive.value);
      if (!panActive.value) startCloudMotion(orbit, floating, motionEnabled, 1400);
    });

  return (
    <View style={{ gap: 10 }}>
      <GestureDetector gesture={Gesture.Simultaneous(pinch, Gesture.Exclusive(pan, tap))}>
        <View
          testID="memory-word-cloud"
          collapsable={false}
          onLayout={(event) => { if (event.nativeEvent.layout.width > 0) setWidth(event.nativeEvent.layout.width); }}
          style={{ height, width: '100%', borderRadius: 22, backgroundColor: palette.bgSubtle, overflow: 'hidden' }}>
          {words.map((word) => <CloudWord key={word.node.id} word={word} projection={projection} onSelect={onSelect} />)}
        </View>
      </GestureDetector>
    </View>
  );
}
