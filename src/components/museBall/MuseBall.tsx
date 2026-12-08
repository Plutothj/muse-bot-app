import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing as REasing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';

import { emotionById, type Emotion, type EmotionEyeSide } from './emotions';
import { orbShades } from '@/src/theme/orbColor';

export type MuseBallProps = {
  /** Emotion id from the original 32-state table, e.g. '02', '30', '33'. */
  emotion?: string;
  size?: number;
  /** One brand hue. All 3D depth is derived from this single color. */
  color?: string;
  /** Enables pointer-driven gaze tracking. */
  interactive?: boolean;
};

const BRAND_ORB = '#0A6BFF';

/** Per-eye shape: openness 0..1 maps to the vertical radius. */
function eyeRadii(side: EmotionEyeSide | undefined, base: EmotionEyeSide | undefined, blink: number) {
  const merged = { ...(base ?? {}), ...(side ?? {}) };
  const openness = merged.open ?? 1;
  const rx = 5.2 * (merged.scaleX ?? 1) * (0.92 + openness * 0.08);
  const ry = 7.4 * (merged.scaleY ?? 1) * openness * blink;
  return { rx: Math.max(0.6, rx), ry: Math.max(0.5, ry) };
}

function EyeShape({
  cx,
  side,
  base,
  blink,
  offsetX,
  offsetY,
}: {
  cx: number;
  side?: EmotionEyeSide;
  base?: EmotionEyeSide;
  blink: number;
  offsetX: number;
  offsetY: number;
}) {
  const merged = { ...(base ?? {}), ...(side ?? {}) };
  const { rx, ry } = eyeRadii(side, base, blink);
  const x = cx + (merged.x ?? 0) + (merged.lookX ?? 0) * 0.6 + offsetX;
  const y = 47 + (merged.y ?? 0) + (merged.lookY ?? 0) * 0.6 + offsetY;
  const rotate = merged.rotate ?? 0;

  // `transform` string keeps rotation working on both native and web
  // (`origin`/`rotation` props emit an invalid DOM attribute on web).
  const transform = rotate ? `rotate(${rotate} ${x} ${y})` : undefined;

  return (
    <G transform={transform}>
      <Ellipse cx={x} cy={y} rx={rx} ry={ry} fill="#FFFFFF" />
    </G>
  );
}

/** Two diagonal strokes — used for error/pained brows. */
function SvgZzz({ x, y, opacity }: { x: number; y: number; opacity: number }) {  return (
    <G opacity={opacity}>
      <Path
        d={`M${x} ${y} h7 l-7 7 h7`}
        stroke="#FFFFFF"
        strokeOpacity={0.7}
        strokeWidth={1.6}
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d={`M${x + 9} ${y - 5} h5 l-5 5 h5`}
        stroke="#FFFFFF"
        strokeOpacity={0.45}
        strokeWidth={1.3}
        strokeLinecap="round"
        fill="none"
      />
    </G>
  );
}

/** Completion confetti: short rays around the sphere. */
function Confetti({ strength }: { strength: number }) {
  const rays = Array.from({ length: 10 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 10 - Math.PI / 2;
    const inner = 50 + Math.cos(angle) * 49;
    const innerY = 50 + Math.sin(angle) * 49;
    const outer = 50 + Math.cos(angle) * 56;
    const outerY = 50 + Math.sin(angle) * 56;
    return { inner, innerY, outer, outerY, index };
  });

  return (
    <G opacity={strength}>
      {rays.map((ray) => (
        <Line
          key={ray.index}
          x1={ray.inner}
          y1={ray.innerY}
          x2={ray.outer}
          y2={ray.outerY}
          stroke="#FFFFFF"
          strokeOpacity={0.55}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ))}
    </G>
  );
}

let gradientSeed = 0;

export function MuseBall({
  emotion = '02',
  size = 44,
  color = BRAND_ORB,
  interactive = true,
}: MuseBallProps) {
  const spec: Emotion = emotionById(emotion);
  const shades = orbShades(color);
  const [blink, setBlink] = useState(1);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [breathScale, setBreathScale] = useState(1);
  const breath = useRef(new Animated.Value(1)).current;
  const [layout, setLayout] = useState({ width: size, height: size });
  const [uid] = useState(() => `mb${(gradientSeed += 1)}`);

  const breatheAmount = spec.body.breathe ?? 0.012;
  const eyeOpenness = (spec.eyes.both?.open ?? 1);
  const hasZzz = Boolean(spec.body.zzz);
  const confetti = spec.body.confetti ?? 0;

  // Gaze drift and the sleeping "zzz" fade are continuous animations, so they
  // run on the UI thread via Reanimated instead of setInterval + setState
  // (AGENTS.md forbids timer-driven animation).
  const rollX = useSharedValue(0);
  const zzzOpacity = useSharedValue(0);
  const idleDrift = useSharedValue(0);

  useEffect(() => {
    if (!interactive || gaze.x !== 0 || gaze.y !== 0) {
      // Pointer is driving the gaze; stop drifting.
      idleDrift.value = withTiming(0, { duration: 200 });
      return;
    }
    if (spec.gaze === false) return;
    idleDrift.value = withRepeat(
      withTiming(1, { duration: 2400, easing: REasing.inOut(REasing.ease) }),
      -1,
      true,
    );
  }, [interactive, spec.gaze, gaze.x, gaze.y, idleDrift]);

  useEffect(() => {
    if (!hasZzz) {
      zzzOpacity.value = withTiming(0, { duration: 300 });
      return;
    }
    zzzOpacity.value = withRepeat(
      withTiming(0.85, { duration: 1600, easing: REasing.inOut(REasing.ease) }),
      -1,
      true,
    );
  }, [hasZzz, zzzOpacity]);

  // Breathing loop, amplitude driven by the emotion's `breathe` value.
  useEffect(() => {
    const amplitude = Math.max(0.004, breatheAmount);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, {
          toValue: 1 + amplitude * 3,
          duration: 2200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(breath, {
          toValue: 1,
          duration: 2200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [breath, breatheAmount]);

  useEffect(() => {
    breath.stopAnimation((value) => setBreathScale(value));
    const id = breath.addListener(({ value }) => setBreathScale(value));
    return () => breath.removeListener(id);
  }, [breath]);

  // Idle blink loop. Longer intervals for calm/sleep states.
  useEffect(() => {
    const [minMs, maxMs] = spec.blinkMs ?? [9000, 14000];
    if (spec.blinkMs === null) {
      setBlink(eyeOpenness < 0.2 ? 0.16 : 1);
      return;
    }
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let blinkTimer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      blinkTimer = setTimeout(() => {
        setBlink(0.12);
        hideTimer = setTimeout(() => {
          setBlink(1);
          schedule();
        }, 120);
      }, minMs + Math.random() * Math.max(1, maxMs - minMs));
    };
    schedule();
    return () => {
      if (blinkTimer) clearTimeout(blinkTimer);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [spec.blinkMs, eyeOpenness]);

  // Idle gaze drifting (glance pattern), unless the pointer is driving it.

  // zzz fades in for sleeping states.

  const bodyRotate = (spec.body.rotate ?? 0) + (gaze.x * 0.6);
  const bodyY = spec.body.y ?? 0;
  const bodyScale = (spec.body.scale ?? 1) * breathScale;

  // Roll is applied on the UI thread; the static rotation stays in style.
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: bodyScale },
      { rotate: `${bodyRotate + idleDrift.value * 1.2}deg` },
      { translateY: bodyY },
    ],
  }));

  const zzzStyle = useAnimatedStyle(() => ({ opacity: zzzOpacity.value }));

  return (
    <View
      style={{ width: size, height: size }}
      onLayout={(event) => setLayout(event.nativeEvent.layout)}
      onTouchMove={(event) => {
        if (!interactive || spec.gaze === false) return;
        const { locationX, locationY } = event.nativeEvent;
        setGaze({
          x: Math.max(-1, Math.min(1, (locationX / layout.width - 0.5) * 2)),
          y: Math.max(-1, Math.min(1, (locationY / layout.height - 0.5) * 2)),
        });
      }}
      onTouchEnd={() => setGaze({ x: 0, y: 0 })}>
      <Reanimated.View style={[{ flex: 1 }, bodyStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100">
          <Defs>
            {/* Monochrome sphere shading — single hue, light from upper-left. */}
            <RadialGradient id={`${uid}-body`} cx="33%" cy="28%" r="76%">
              <Stop offset="0" stopColor={shades.highlight} />
              <Stop offset="0.38" stopColor={shades.light} />
              <Stop offset="0.72" stopColor={shades.base} />
              <Stop offset="1" stopColor={shades.dark} />
            </RadialGradient>
            <RadialGradient id={`${uid}-spec`} cx="30%" cy="24%" r="26%">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.72} />
              <Stop offset="0.55" stopColor="#FFFFFF" stopOpacity={0.16} />
              <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
            </RadialGradient>
          </Defs>

          <Ellipse cx={50} cy={92} rx={26} ry={4.5} fill="#000000" fillOpacity={0.09} />

          {confetti > 0 ? <Confetti strength={confetti} /> : null}

          <Circle cx={50} cy={50} r={46} fill={`url(#${uid}-body)`} />

          {/* Terminator crescent on the lower-right edge. */}
          <Path d="M50 4 A46 46 0 0 1 50 96 A46 46 0 0 0 50 4" fill={shades.deepest} fillOpacity={0.26} />

          {/* Lit rim. */}
          <Path
            d="M50 4 A46 46 0 0 0 50 96"
            fill="none"
            stroke={shades.highlight}
            strokeOpacity={0.42}
            strokeWidth={1.4}
          />

          <Ellipse cx={34} cy={25} rx={17} ry={11} fill={`url(#${uid}-spec)`} />

          {/* Agent working states: orbiting arc. */}
          {spec.body.orbit ? (
            <Circle
              cx={50}
              cy={50}
              r={41}
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity={0.55}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeDasharray="46 212"
              transform="rotate(-90 50 50)"
            />
          ) : null}

          <EyeShape
            cx={38.5}
            side={spec.eyes.left ?? spec.eyes.both}
            base={spec.eyes.both}
            blink={blink}
            offsetX={gaze.x * 1.8}
            offsetY={gaze.y * 1.2}
          />
          <EyeShape
            cx={61.5}
            side={spec.eyes.right ?? spec.eyes.both}
            base={spec.eyes.both}
            blink={blink}
            offsetX={gaze.x * 1.8}
            offsetY={gaze.y * 1.2}
          />
        </Svg>

        {/* Sleep glyph lives outside the Svg so it isn't clipped by the viewBox. */}
        {hasZzz ? (
          <Reanimated.View style={[styles.zzz, zzzStyle]} pointerEvents="none">
            <Svg width="28" height="22" viewBox="0 0 28 22">
              <SvgZzz x={2} y={14} opacity={1} />
            </Svg>
          </Reanimated.View>
        ) : null}
      </Reanimated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  zzz: { position: 'absolute', top: 2, right: 2, width: 28, height: 22 },
});
