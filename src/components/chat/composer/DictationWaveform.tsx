import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSpeechRecognitionEvent } from 'expo-speech-recognition';

/**
 * Dictation waveform.
 *
 * Two design points matter here:
 *
 *  1. The mic level is written straight into a Reanimated SharedValue, so a
 *     60ms volume event never re-renders the composer. Rendering it through
 *     React state (the previous approach) made the whole sheet repaint ~16x/s
 *     while the user was speaking.
 *  2. The bars combine a bell-shaped envelope with per-bar phase offsets, so the
 *     shape reads as a wave instead of N copies of the same value.
 */

/** Subscribes to `volumechange` and normalises the -2..10 range to 0..1. */
export function useDictationVolume(active: boolean): SharedValue<number> {
  const volume = useSharedValue(0);

  useSpeechRecognitionEvent('volumechange', (event) => {
    if (!active) return;
    const raw = typeof event.value === 'number' ? event.value : 0;
    const normalized = Math.max(0, Math.min(1, raw / 10));
    // Slight non-linear boost so ordinary speech still produces visible motion.
    const boosted = Math.pow(normalized, 0.75);
    volume.value = withSpring(boosted, { damping: 14, stiffness: 240, mass: 0.45 });
  });

  useEffect(() => {
    if (!active) volume.value = withTiming(0, { duration: 180 });
  }, [active, volume]);

  return volume;
}

export interface DictationWaveformProps {
  active: boolean;
  volume: SharedValue<number>;
  barCount?: number;
  maxHeight?: number;
  minHeight?: number;
  barWidth?: number;
  barGap?: number;
  color?: string;
  inactiveColor?: string;
  style?: StyleProp<ViewStyle>;
}

type BarProps = {
  index: number;
  barCount: number;
  active: boolean;
  volume: SharedValue<number>;
  phase: SharedValue<number>;
  maxHeight: number;
  minHeight: number;
  barWidth: number;
  color: string;
  inactiveColor: string;
};

const WaveformBar = React.memo(function WaveformBar({
  index,
  barCount,
  active,
  volume,
  phase,
  maxHeight,
  minHeight,
  barWidth,
  color,
  inactiveColor,
}: BarProps) {
  // Bell envelope: tall in the middle, short at the edges.
  const envelope = useMemo(() => {
    const ratio = (index + 0.5) / barCount;
    return 0.32 + 0.68 * Math.sin(Math.PI * ratio);
  }, [index, barCount]);

  // Offset phases so the crest travels along the row like water.
  const phaseOffset = useMemo(() => index * 0.58, [index]);

  const animatedStyle = useAnimatedStyle(() => {
    if (!active) return { height: minHeight, opacity: 0.45 };

    const wave = 0.5 + 0.5 * Math.sin(phase.value + phaseOffset);
    const secondaryWave = 0.5 + 0.5 * Math.cos(phase.value * 1.6 - phaseOffset * 0.8);

    // Even in silence the bars breathe a little, which is what distinguishes
    // "listening but nobody is talking" from "microphone is dead".
    const idleLevel = 0.08 + 0.1 * wave;
    const speechLevel = volume.value * (0.55 + 0.45 * secondaryWave);
    const level = Math.min(1, (idleLevel + speechLevel) * envelope);

    return {
      height: minHeight + (maxHeight - minHeight) * level,
      opacity: 0.52 + 0.48 * Math.min(1, level * 1.25),
    };
  }, [active, envelope, phaseOffset, maxHeight, minHeight]);

  return (
    <Animated.View
      style={[
        {
          width: barWidth,
          borderRadius: barWidth / 2,
          backgroundColor: active ? color : inactiveColor,
        },
        animatedStyle,
      ]}
    />
  );
});

export function DictationWaveform({
  active,
  volume,
  barCount = 16,
  maxHeight = 28,
  minHeight = 4,
  barWidth = 3,
  barGap = 3.5,
  color = '#2563EB',
  inactiveColor = '#CBD5E1',
  style,
}: DictationWaveformProps) {
  const phase = useSharedValue(0);

  useEffect(() => {
    if (active) {
      phase.value = 0;
      phase.value = withRepeat(
        withTiming(Math.PI * 2, { duration: 1350, easing: Easing.linear }),
        -1,
        false,
      );
    } else {
      cancelAnimation(phase);
      phase.value = 0;
    }
    return () => cancelAnimation(phase);
  }, [active, phase]);

  const bars = useMemo(() => Array.from({ length: barCount }, (_, i) => i), [barCount]);

  return (
    <View
      style={[styles.container, { height: maxHeight, gap: barGap }, style]}
      accessibilityRole="image"
      accessibilityLabel={active ? '正在听写语音' : '语音听写未开启'}>
      {bars.map((index) => (
        <WaveformBar
          key={index}
          index={index}
          barCount={barCount}
          active={active}
          volume={volume}
          phase={phase}
          maxHeight={maxHeight}
          minHeight={minHeight}
          barWidth={barWidth}
          color={color}
          inactiveColor={inactiveColor}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
});
