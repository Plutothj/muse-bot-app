import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  cancelAnimation,
  Easing as REasing,
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { emotionById, type Emotion, type EmotionEyeSide } from './emotions';
import { orbShades } from '@/src/theme/orbColor';

export type MuseBallProps = {
  /** Emotion id from the 32-state grok-ball table, e.g. '02', '30', '33'. */
  emotion?: string;
  /** Diameter of the sphere itself, in px. Orbital effects bleed outside it. */
  size?: number;
  /** One brand hue. All 3D sphere depth is derived from this single color. */
  color?: string;
  /** Optional eye scale multiplier; small spheres get a stronger default. */
  eyeScale?: number;
  /** Enables pointer-driven gaze tracking & tap boop/combo interactions. */
  interactive?: boolean;
};

const BRAND_ORB = '#0A6BFF';

/**
 * The sphere always lives at (50, 50) with r=46 inside a 0..100 unit space.
 * The stage is deliberately larger than the sphere: ribbons orbit at r≈58–62
 * and confetti flies out to r≈70, so the canvas gets 30 units of bleed on every
 * side. `size` stays the *sphere* diameter — a 46px header orb still renders a
 * 46px ball, while the 1.65× stage is allowed to overflow the layout box.
 */
const SPHERE_R = 46;
const VIEW_MIN = -26;
const VIEW_SPAN = 152;
const BLEED = 30;
const TAU = Math.PI * 2;

const CONFETTI_COLORS = ['#FF5E7E', '#FFBE0B', '#38BDF8', '#06D6A0', '#A855F7', '#FB7185'];

/** Five-point star, radius 1, used for a few gold confetti pieces. */
const STAR_PATH = (() => {
  const points: string[] = [];
  for (let index = 0; index < 10; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const radius = index % 2 === 0 ? 1 : 0.42;
    points.push(`${(Math.cos(angle) * radius).toFixed(3)} ${(Math.sin(angle) * radius).toFixed(3)}`);
  }
  return `M${points.join('L')}Z`;
})();

const GLANCE_TARGETS = [
  { x: 0, y: 0 },
  { x: 13, y: -3 },
  { x: -13, y: -4 },
  { x: 7, y: 5 },
  { x: -7, y: 4 },
  { x: 2, y: -9 },
];

/**
 * Eye shapes, not full 48-point rings.
 *
 * The original engine morphs between 25 hand-authored 48-point eyelid rings.
 * Porting ~2,400 points would add a large data blob for a detail that is only
 * legible at 96px+, so the same expressions are reproduced parametrically and
 * cycled the way the original's `pool` works.
 */
type EyeVariant =
  | 'neutral'
  | 'smile'
  | 'sleep'
  | 'angry'
  | 'curious'
  | 'sad'
  | 'shy'
  | 'surprised'
  | 'thinking'
  | 'scan'
  | 'wink';

/**
 * Per-emotion eye pools. The emotion table describes states as *cycl[ing]*
 * through several eye rings (e.g. 40 检索资料 rotates six scan rings); a single
 * static shape per state was the main reason every expression looked alike.
 */
const VARIANT_POOLS: Record<string, EyeVariant[]> = {
  '00': ['sleep'],
  '01': ['sleep', 'neutral'],
  '02': ['neutral', 'curious'],
  '03': ['curious', 'neutral'],
  '04': ['sleep', 'neutral'],
  '05': ['neutral', 'scan'],
  '06': ['sleep'],
  '07': ['surprised', 'neutral'],
  '10': ['smile', 'neutral'],
  '11': ['curious', 'neutral'],
  '12': ['sad', 'sleep'],
  '13': ['surprised', 'neutral'],
  '14': ['shy', 'smile'],
  '15': ['sleep', 'sad'],
  '16': ['scan', 'neutral'],
  '17': ['surprised', 'curious'],
  '18': ['sad', 'neutral'],
  '19': ['smile', 'neutral'],
  '20': ['curious', 'surprised'],
  '21': ['angry', 'surprised'],
  '30': ['thinking', 'curious', 'neutral'],
  '31': ['smile', 'neutral'],
  '32': ['scan', 'neutral'],
  '33': ['smile', 'neutral'],
  '34': ['surprised', 'angry'],
  '35': ['neutral', 'scan'],
  '36': ['scan', 'neutral'],
  '37': ['thinking', 'neutral'],
  '38': ['angry', 'sleep'],
  '39': ['scan', 'neutral'],
  '40': ['scan', 'curious', 'neutral'],
  '41': ['sleep', 'neutral'],
};

/** How long one eye pool entry holds, mirroring the original `poolMs`. */
const POOL_MS: Record<string, [number, number]> = {  '00': [6000, 10000],
  '02': [3200, 5600],
  '04': [3500, 6000],
  '07': [800, 900],
  '11': [2200, 3800],
  '15': [4000, 8000],
  '17': [900, 1800],
  '21': [2200, 3800],
  '30': [2000, 3600],
  '32': [1800, 3200],
  '34': [2000, 3600],
  '40': [1000, 1800],
};

type EyeColors = { catchlight: string; pupil: string };
type EyeGeometry = { cx: number; cy: number; rx: number; ry: number; rotate: number };

/** Stable fallback so a custom emotion id never re-triggers the pool timer. */
const DEFAULT_POOL: EyeVariant[] = ['neutral'];

function eyeGeometry(
  cx: number,
  side: EmotionEyeSide | undefined,
  base: EmotionEyeSide | undefined,
  fallbackOpenness: number,
  eyeScale: number,
): EyeGeometry {
  const merged = { ...(base ?? {}), ...(side ?? {}) };
  const openness = merged.open ?? fallbackOpenness;
  const rx = 5.4 * eyeScale * (merged.scaleX ?? 1) * (0.92 + openness * 0.08);
  const ry = 7.6 * eyeScale * (merged.scaleY ?? 1) * openness;
  return {
    cx: cx + (merged.x ?? 0) + (merged.lookX ?? 0) * 0.65,
    cy: 47 + (merged.y ?? 0) + (merged.lookY ?? 0) * 0.65,
    rx: Math.max(0.9, rx),
    ry: Math.max(0.7, ry),
    rotate: merged.rotate ?? 0,
  };
}

function EyeMark({
  geometry,
  variant,
  isLeft,
  colors,
}: {
  geometry: EyeGeometry;
  variant: EyeVariant;
  isLeft: boolean;
  colors: EyeColors;
}) {
  const { cx, cy, rx, ry } = geometry;

  if (variant === 'smile' || (variant === 'wink' && isLeft)) {
    // Upturned arc: the classic closed-happy eye.
    return (
      <Path
        d={`M${cx - rx * 1.12} ${cy + ry * 0.4} Q${cx} ${cy - ry * 0.95} ${cx + rx * 1.12} ${cy + ry * 0.4}`}
        stroke="#FFFFFF"
        strokeWidth={2.9}
        strokeLinecap="round"
        fill="none"
      />
    );
  }

  if (variant === 'sleep') {
    return (
      <Path
        d={`M${cx - rx * 1.08} ${cy - ry * 0.08} Q${cx} ${cy + ry * 0.55} ${cx + rx * 1.08} ${cy - ry * 0.08}`}
        stroke="#FFFFFF"
        strokeWidth={2.4}
        strokeLinecap="round"
        fill="none"
      />
    );
  }

  if (variant === 'angry') {
    // Inner corner drops: reads as a brow pressing down toward the nose.
    const tilt = isLeft ? 1 : -1;
    const topLeft = cy - ry * (tilt > 0 ? 1 : 0.18);
    const topRight = cy - ry * (tilt > 0 ? 0.18 : 1);
    return (
      <Path
        d={`M${cx - rx} ${topLeft} L${cx + rx} ${topRight} Q${cx + rx} ${cy + ry * 0.95} ${cx} ${cy + ry * 0.95} Q${cx - rx} ${cy + ry * 0.95} ${cx - rx} ${topLeft} Z`}
        fill="#FFFFFF"
      />
    );
  }

  if (variant === 'sad') {
    // Outer corner drops; the eyelid hangs on the side away from the nose.
    const tilt = isLeft ? -1 : 1;
    const topLeft = cy - ry * (tilt > 0 ? 0.9 : 0.28);
    const topRight = cy - ry * (tilt > 0 ? 0.28 : 0.9);
    return (
      <Path
        d={`M${cx - rx} ${topLeft} L${cx + rx} ${topRight} Q${cx + rx} ${cy + ry * 0.9} ${cx} ${cy + ry * 0.9} Q${cx - rx} ${cy + ry * 0.9} ${cx - rx} ${topLeft} Z`}
        fill="#FFFFFF"
      />
    );
  }

  if (variant === 'thinking') {
    // Bottom-heavy crescent: the pupil has rolled up under the upper lid. It
    // needs real body, otherwise the shape reads as a closed/sleeping eye.
    return (
      <Path
        d={`M${cx - rx} ${cy - ry * 0.12} Q${cx} ${cy + ry * 1.35} ${cx + rx} ${cy - ry * 0.12} Q${cx} ${cy + ry * 0.5} ${cx - rx} ${cy - ry * 0.12} Z`}
        fill="#FFFFFF"
      />
    );
  }

  if (variant === 'surprised') {
    const radius = Math.max(rx * 1.06, ry * 0.96);
    return (
      <G>
        <Circle cx={cx} cy={cy} r={radius} fill="#FFFFFF" />
        <Circle
          cx={cx - radius * 0.24}
          cy={cy - radius * 0.26}
          r={radius * 0.22}
          fill={colors.pupil}
          fillOpacity={0.2}
        />
      </G>
    );
  }

  if (variant === 'scan') {
    // Wide, narrow lens: the radar-sweep expression from 40 检索资料.
    const width = rx * 2.05;
    const height = Math.max(2.9, ry * 1.05);
    return (
      <G>
        <Rect
          x={cx - width / 2}
          y={cy - height / 2}
          width={width}
          height={height}
          rx={height / 2}
          fill="#FFFFFF"
        />
        <Circle cx={cx + width * 0.16} cy={cy} r={height * 0.28} fill={colors.pupil} fillOpacity={0.22} />
      </G>
    );
  }

  if (variant === 'curious') {
    // Deliberately asymmetric pair — 疑惑 / 困惑 need one eye to look bigger.
    const factor = isLeft ? 1.12 : 0.84;
    return (
      <G>
        <Ellipse cx={cx} cy={cy} rx={rx * factor} ry={ry * factor} fill="#FFFFFF" />
        <Circle
          cx={cx - rx * 0.26}
          cy={cy - ry * 0.3}
          r={Math.max(1, rx * 0.2)}
          fill={colors.catchlight}
          fillOpacity={0.55}
        />
      </G>
    );
  }

  if (variant === 'shy') {
    return (
      <G>
        <Ellipse cx={cx} cy={cy} rx={rx * 0.88} ry={ry * 0.9} fill="#FFFFFF" />
        <Circle
          cx={cx - rx * 0.22}
          cy={cy - ry * 0.26}
          r={Math.max(0.9, rx * 0.18)}
          fill={colors.catchlight}
          fillOpacity={0.5}
        />
      </G>
    );
  }

  // Neutral & the open eye of a wink: soft oval with a catchlight.
  return (
    <G>
      <Ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="#FFFFFF" />
      <Circle
        cx={cx - rx * 0.28}
        cy={cy - ry * 0.3}
        r={Math.max(1.1, rx * 0.22)}
        fill={colors.catchlight}
        fillOpacity={0.55}
      />
    </G>
  );
}

const AnimatedG = Reanimated.createAnimatedComponent(G);
const AnimatedPath = Reanimated.createAnimatedComponent(Path);
const AnimatedEllipse = Reanimated.createAnimatedComponent(Ellipse);
const AnimatedCircle = Reanimated.createAnimatedComponent(Circle);

function AnimatedEye({
  geometry,
  variant,
  isLeft,
  colors,
  dx,
  dy,
  open,
}: {
  geometry: EyeGeometry;
  variant: EyeVariant;
  isLeft: boolean;
  colors: EyeColors;
  dx: { value: number };
  dy: { value: number };
  open: { value: number };
}) {
  const animatedProps = useAnimatedProps(() => {
    // SVG transforms are in viewBox units, not pixels: translating by `size`
    // here (the old code did) made every offset shrink with the orb.
    const scaleY = Math.max(0.08, 1 + open.value * 0.35);
    return {
      translateX: dx.value,
      translateY: dy.value,
      scaleY,
      rotation: geometry.rotate,
      originX: geometry.cx,
      originY: geometry.cy,
    };
  });

  return (
    <AnimatedG animatedProps={animatedProps}>
      <EyeMark geometry={geometry} variant={variant} isLeft={isLeft} colors={colors} />
    </AnimatedG>
  );
}

/**
 * Builds one tapered ribbon band, split into the part behind and the part in
 * front of the sphere.
 *
 * Points are sampled along a tilted ellipse; `sin(theta) >= 0` is treated as
 * the near half. The band is a filled polygon whose half-width tapers from the
 * head to the tail (the original engine's "头宽尾细"), not a constant-width
 * stroke. It runs inside a Reanimated worklet because the path is regenerated
 * every frame — no React render is involved.
 */
function ribbonPath(
  head: number,
  layer: 'back' | 'front',
  rx: number,
  ry: number,
  cy: number,
  arc: number,
  width: number,
): string {
  'worklet';
  const steps = 18;
  const xs: number[] = [];
  const ys: number[] = [];
  const ws: number[] = [];
  const fronts: boolean[] = [];

  for (let index = 0; index <= steps; index += 1) {
    const lam = head - (index / steps) * arc;
    const sin = Math.sin(lam);
    const cos = Math.cos(lam);
    // Head (index 0) is widest; the tail fades to a thin wisp. The depth term
    // narrows the band as it rolls toward the far side of the sphere.
    const taper = 0.2 + 0.8 * (1 - index / steps);
    const depth = 0.72 + 0.28 * Math.max(0, sin);
    xs.push(50 + cos * rx);
    ys.push(cy + sin * ry);
    ws.push(width * taper * depth);
    fronts.push(sin >= 0);
  }

  const normalX: number[] = [];
  const normalY: number[] = [];
  const tangentX: number[] = [];
  const tangentY: number[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const prev = index > 0 ? index - 1 : index;
    const next = index < steps ? index + 1 : index;
    const dx = xs[next] - xs[prev];
    const dy = ys[next] - ys[prev];
    const length = Math.sqrt(dx * dx + dy * dy) || 1;
    normalX.push(-dy / length);
    normalY.push(dx / length);
    tangentX.push(dx / length);
    tangentY.push(dy / length);
  }

  let path = '';
  let runStart = -1;

  for (let index = 0; index <= steps; index += 1) {
    const visible = layer === 'front' ? fronts[index] : !fronts[index];

    if (visible && runStart < 0) runStart = index;

    if ((!visible || index === steps) && runStart >= 0) {
      const runEnd = visible && index === steps ? steps : index - 1;

      if (runEnd > runStart) {
        for (let k = runStart; k <= runEnd; k += 1) {
          const px = xs[k] + normalX[k] * ws[k];
          const py = ys[k] + normalY[k] * ws[k];
          path += `${k === runStart ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)}`;
        }
        // Round the tail by bulging one half-width past the last sample; a
        // flat cut made each arc read as a bent sticker.
        path += `Q${(xs[runEnd] + tangentX[runEnd] * ws[runEnd]).toFixed(2)} ${(
          ys[runEnd] +
          tangentY[runEnd] * ws[runEnd]
        ).toFixed(2)} ${(xs[runEnd] - normalX[runEnd] * ws[runEnd]).toFixed(2)} ${(
          ys[runEnd] -
          normalY[runEnd] * ws[runEnd]
        ).toFixed(2)}`;

        for (let k = runEnd - 1; k >= runStart; k -= 1) {
          const px = xs[k] - normalX[k] * ws[k];
          const py = ys[k] - normalY[k] * ws[k];
          path += `L${px.toFixed(2)} ${py.toFixed(2)}`;
        }
        // Same for the head, in the opposite direction.
        path += `Q${(xs[runStart] - tangentX[runStart] * ws[runStart]).toFixed(2)} ${(
          ys[runStart] -
          tangentY[runStart] * ws[runStart]
        ).toFixed(2)} ${(xs[runStart] + normalX[runStart] * ws[runStart]).toFixed(2)} ${(
          ys[runStart] +
          normalY[runStart] * ws[runStart]
        ).toFixed(2)}Z`;
      }

      runStart = -1;
    }
  }

  return path;
}

function Ribbon({
  phase,
  gradientId,
  layer,
  rx,
  ry,
  cy,
  tiltDeg,
  arc,
  width,
  opacity,
  phaseOffset = 0,
}: {
  phase: { value: number };
  gradientId: string;
  layer: 'back' | 'front';
  rx: number;
  ry: number;
  cy: number;
  tiltDeg: number;
  arc: number;
  width: number;
  opacity: number;
  phaseOffset?: number;
}) {
  const animatedProps = useAnimatedProps(() => {
    const head = ((phase.value + phaseOffset) % 1) * TAU;
    return { d: ribbonPath(head, layer, rx, ry, cy, arc, width) };
  });

  return (
    <G transform={`rotate(${tiltDeg} 50 ${cy})`} opacity={opacity}>
      <AnimatedPath animatedProps={animatedProps} fill={`url(#${gradientId})`} />
    </G>
  );
}

type ConfettiSpec = {
  index: number;
  angle: number;
  start: number;
  travel: number;
  gravity: number;
  color: string;
  size: number;
  spin: number;
  delay: number;
  shape: 'star' | 'dot' | 'strip';
};

function makeConfetti(): ConfettiSpec[] {
  return Array.from({ length: 16 }, (_, index) => {
    const shape: ConfettiSpec['shape'] = index % 7 === 0 ? 'star' : index % 3 === 0 ? 'dot' : 'strip';
    return {
      index,
      // Fan the burst evenly, then jitter so it never looks like a wheel.
      angle: (TAU * index) / 16 - Math.PI / 2 + (Math.random() - 0.5) * 0.3,
      start: 39 + Math.random() * 6,
      travel: 10 + Math.random() * 18,
      gravity: 2 + Math.random() * 5,
      color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
      size: shape === 'star' ? 5.4 + Math.random() * 2 : 3.4 + Math.random() * 2.2,
      spin: (Math.random() < 0.5 ? -1 : 1) * (120 + Math.random() * 260),
      delay: Math.random() * 0.12,
      shape,
    };
  });
}

function ConfettiPiece({
  spec,
  progress,
}: {
  spec: ConfettiSpec;
  progress: { value: number };
}) {
  const animatedProps = useAnimatedProps(() => {
    'worklet';
    const local = Math.max(0, Math.min(1, (progress.value - spec.delay) / (1 - spec.delay)));
    // Fast launch, gentle drift, then a short gravity droop.
    const eased = 1 - Math.pow(1 - local, 2.6);
    const radius = spec.start + spec.travel * eased;
    const x = 50 + Math.cos(spec.angle) * radius;
    const y = 50 + Math.sin(spec.angle) * radius + spec.gravity * local * local;
    const fadeIn = local < 0.08 ? local / 0.08 : 1;
    const fadeOut = local > 0.62 ? Math.max(0, 1 - (local - 0.62) / 0.38) : 1;
    return {
      translateX: x,
      translateY: y,
      rotation: local * spec.spin,
      opacity: Math.min(1, fadeIn * fadeOut),
    };
  });

  return (
    <AnimatedG animatedProps={animatedProps}>
      {spec.shape === 'star' ? (
        <Path d={STAR_PATH} fill={spec.color} transform={`scale(${spec.size})`} />
      ) : spec.shape === 'dot' ? (
        <Circle r={spec.size / 2} fill={spec.color} />
      ) : (
        <Rect
          x={-spec.size / 2}
          y={-spec.size * 0.3}
          width={spec.size}
          height={spec.size * 0.6}
          rx={spec.size * 0.12}
          fill={spec.color}
        />
      )}
    </AnimatedG>
  );
}

function ConfettiBurst({ active, burstKey }: { active: boolean; burstKey: number }) {
  const progress = useSharedValue(0);
  const pieces = useMemo(makeConfetti, []);

  useEffect(() => {
    if (!active) {
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: 1480,
      easing: REasing.out(REasing.cubic),
    });
  }, [active, burstKey, progress]);

  if (!active) return null;

  return (
    <G>
      {pieces.map((piece) => (
        <ConfettiPiece key={piece.index} spec={piece} progress={progress} />
      ))}
    </G>
  );
}

function SvgZzz({ x, y, opacity }: { x: number; y: number; opacity: number }) {
  return (
    <G opacity={opacity}>
      <Path
        d={`M${x} ${y} h7 l-7 7 h7`}
        stroke="#FFFFFF"
        strokeOpacity={0.85}
        strokeWidth={1.8}
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d={`M${x + 9} ${y - 5} h5 l-5 5 h5`}
        stroke="#FFFFFF"
        strokeOpacity={0.55}
        strokeWidth={1.4}
        strokeLinecap="round"
        fill="none"
      />
    </G>
  );
}

let gradientSeed = 0;

export function MuseBall({
  emotion = '02',
  size = 44,
  color = BRAND_ORB,
  eyeScale,
  interactive = true,
}: MuseBallProps) {
  const spec: Emotion = emotionById(emotion);
  // Emotions carry their own tint (error red, sleep cream, shy pink). Derived
  // from that tint so a red state cannot keep rendering as a blue ball.
  const shades = orbShades(spec.body.color ?? color);
  const [uid] = useState(() => `mb${(gradientSeed += 1)}`);
  const [pressed, setPressed] = useState(false);

  // Poke smile & triple-tap celebration.
  const [pokeSmile, setPokeSmile] = useState(false);
  const [comboActive, setComboActive] = useState(false);
  const [comboBurstKey, setComboBurstKey] = useState(0);
  const [confettiKey, setConfettiKey] = useState(0);
  const pokeSmileTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const comboTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tapTimesRef = useRef<number[]>([]);

  // 1.35 at header size: at 46px the old 0.9-openness ellipses were 5px wide,
  // which is why every expression read as the same dot. Larger stages keep the
  // proportional face.
  const resolvedEyeScale = eyeScale ?? (size <= 56 ? 1.35 : size <= 120 ? 1.12 : 1);
  const eyeFallbackOpenness = spec.openness ?? 1;
  const pool = VARIANT_POOLS[spec.id] ?? DEFAULT_POOL;
  const [variant, setVariant] = useState<EyeVariant>(pool[0]);
  const activeVariant: EyeVariant = pokeSmile ? 'smile' : variant;

  const leftEye = eyeGeometry(
    38,
    spec.eyes.left ?? spec.eyes.both,
    spec.eyes.both,
    eyeFallbackOpenness,
    resolvedEyeScale,
  );
  const rightEye = eyeGeometry(
    62,
    spec.eyes.right ?? spec.eyes.both,
    spec.eyes.both,
    eyeFallbackOpenness,
    resolvedEyeScale,
  );

  // ---------------------------------------------------------------------------
  // UI-thread shared values — nothing below triggers a React render.
  // ---------------------------------------------------------------------------
  const breath = useSharedValue(1);
  const glanceX = useSharedValue(0);
  const glanceY = useSharedValue(0);
  const animX = useSharedValue(0);
  const animY = useSharedValue(0);
  const animRot = useSharedValue(0);
  const animJitterX = useSharedValue(0);
  const animPulse = useSharedValue(1);
  const animEyeOpen = useSharedValue(0);
  const animLeftX = useSharedValue(0);
  const animLeftY = useSharedValue(0);
  const animLeftOpen = useSharedValue(0);
  const animRightX = useSharedValue(0);
  const animRightY = useSharedValue(0);
  const animRightOpen = useSharedValue(0);
  const blink = useSharedValue(1);
  const squashX = useSharedValue(1);
  const squashY = useSharedValue(1);
  const zzzOpacity = useSharedValue(0);
  const pointerActive = useSharedValue(0);
  /** 0..1 driver for the orbital ribbons. */
  const ribbonPhase = useSharedValue(0);
  /** Horizontal yaw in radians. 0 = facing front, π = fully turned away. */
  const yaw = useSharedValue(0);
  /** Head shake for 38 拒绝/受限. */
  const rejectShake = useSharedValue(0);
  /** Red-white alert overlay for 34 出错. */
  const alertFlash = useSharedValue(0);

  // px per viewBox unit. The sphere is 92 units across, so a 46px orb keeps
  // 1 unit = 0.5px while the 152-unit stage bleeds outside the layout box.
  const unit = size / (SPHERE_R * 2);
  const canvasSize = VIEW_SPAN * unit;
  const canvasOffset = -(SPHERE_R + BLEED) * unit;
  const canvasStyle = {
    position: 'absolute' as const,
    left: canvasOffset,
    top: canvasOffset,
    width: canvasSize,
    height: canvasSize,
  };

  const showOrbit = Boolean(spec.body.orbit);
  const showRibbons = Boolean(spec.body.ribbons) || comboActive;
  const showConfetti = Boolean(spec.body.confetti) || comboActive;
  const showBlush = spec.id === '14' || comboActive || pokeSmile;

  // --- Ribbon phase driver ---------------------------------------------------
  useEffect(() => {
    if (!showOrbit && !showRibbons) return;
    ribbonPhase.value = 0;
    ribbonPhase.value = withRepeat(
      withTiming(1, {
        duration: showRibbons ? 1750 : 2400,
        easing: REasing.linear,
      }),
      -1,
      false,
    );
    return () => cancelAnimation(ribbonPhase);
  }, [showOrbit, showRibbons, ribbonPhase]);

  // --- Emotion transition choreography --------------------------------------
  const lastEmotionRef = useRef(spec.id);

  useEffect(() => {
    const changed = lastEmotionRef.current !== spec.id;
    lastEmotionRef.current = spec.id;

    if (changed) {
      // A squash on entry makes the expression swap read as a reaction.
      squashX.value = withSequence(
        withTiming(1.12, { duration: 90 }),
        withSpring(1, { damping: 14, stiffness: 220 }),
      );
      squashY.value = withSequence(
        withTiming(0.9, { duration: 90 }),
        withSpring(1, { damping: 14, stiffness: 220 }),
      );
      // Blink over the shape change instead of popping between eyelids.
      blink.value = withSequence(
        withTiming(0.16, { duration: 60 }),
        withTiming(1.06, { duration: 90 }),
        withTiming(1, { duration: 80 }),
      );
    }

    // 33 任务完成: a genuine 360° yaw spin. The eyes hide as they rotate to the
    // back of the sphere, which is what sells the turn at header size.
    if (spec.id === '33') {
      setConfettiKey((key) => key + 1);
      yaw.value = 0;
      yaw.value = withTiming(TAU, {
        duration: 960,
        easing: REasing.inOut(REasing.cubic),
      });
    } else {
      // Do NOT withTiming back to 0: from 2π that animates a full reverse spin.
      // 0 and 2π are the same pose, so snapping is invisible.
      yaw.value = 0;
    }

    // 38 拒绝/受限: a decisive double head-shake.
    if (spec.id === '38') {
      rejectShake.value = withSequence(
        withTiming(-12, { duration: 75 }),
        withTiming(12, { duration: 110 }),
        withTiming(-9, { duration: 100 }),
        withTiming(7, { duration: 95 }),
        withTiming(0, { duration: 110 }),
      );
    } else {
      rejectShake.value = 0;
    }

    // 34 出错: sharp red-white alert pulse.
    if (spec.id === '34') {
      alertFlash.value = withSequence(
        withTiming(0.45, { duration: 90 }),
        withTiming(0, { duration: 120 }),
        withTiming(0.4, { duration: 90 }),
        withTiming(0, { duration: 160 }),
      );
    } else {
      alertFlash.value = 0;
    }
  }, [spec.id, squashX, squashY, yaw, rejectShake, alertFlash, blink]);

  // --- Eye pool cycling ------------------------------------------------------
  useEffect(() => {
    setVariant(pool[0]);
    if (pool.length <= 1) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const [minMs, maxMs] = POOL_MS[spec.id] ?? [2800, 4600];

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(
        () => {
          if (cancelled) return;
          setVariant(pool[Math.floor(Math.random() * pool.length)]);
          // Mask the geometric swap with a blink, like the original engine.
          blink.value = withSequence(
            withTiming(0.2, { duration: 60 }),
            withTiming(1, { duration: 110 }),
          );
          schedule();
        },
        minMs + Math.random() * Math.max(1, maxMs - minMs),
      );
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [spec.id, pool, blink]);

  // --- Breathing -------------------------------------------------------------
  useEffect(() => {
    const amplitude = Math.max(0.006, spec.body.breathe ?? 0.012);
    breath.value = withRepeat(
      withTiming(1 + amplitude * 3.2, {
        duration: 2100,
        easing: REasing.inOut(REasing.ease),
      }),
      -1,
      true,
    );
  }, [breath, spec.body.breathe]);

  // --- Declarative anims (sine / scan / glance / jitter / pulse / blink) -----
  const anims = spec.anims;

  // Reset on state change: the frame callback below is disabled when a state
  // has no anims, so without this the last sine offsets would freeze in place.
  useEffect(() => {
    animX.value = 0;
    animY.value = 0;
    animRot.value = 0;
    animJitterX.value = 0;
    animPulse.value = 1;
    animEyeOpen.value = 0;
    animLeftX.value = 0;
    animLeftY.value = 0;
    animLeftOpen.value = 0;
    animRightX.value = 0;
    animRightY.value = 0;
    animRightOpen.value = 0;
  }, [
    spec.id,
    animX,
    animY,
    animRot,
    animJitterX,
    animPulse,
    animEyeOpen,
    animLeftX,
    animLeftY,
    animLeftOpen,
    animRightX,
    animRightY,
    animRightOpen,
  ]);

  useFrameCallback((info) => {
    const t = (info.timestamp ?? 0) / 1000;
    let x = 0;
    let y = 0;
    let rot = 0;
    let jitter = 0;
    let pulse = 1;
    let eyeOpenBoost = 0;
    let leftX = 0;
    let leftY = 0;
    let leftOpen = 0;
    let rightX = 0;
    let rightY = 0;
    let rightOpen = 0;

    for (const anim of anims) {
      const amp = anim.amp ?? 0;
      const phase = anim.phase ?? 0;
      const target = anim.target ?? 'eyes';

      let dx = 0;
      let dy = 0;
      let dRot = 0;
      let dJitter = 0;
      let dPulse = 1;
      let dOpen = 0;

      if (anim.type === 'sine' || anim.type === 'scan') {
        const period = Math.max(0.2, (anim.period ?? 3000) / 1000);
        const wave = Math.sin((t / period) * Math.PI * 2 + phase) * amp;
        if (anim.prop === 'lookX') dx = wave;
        else if (anim.prop === 'lookY' || anim.prop === 'y') dy = wave;
        else if (anim.prop === 'x') dJitter = wave;
        else if (anim.prop === 'rotate') dRot = wave;
        else if (anim.prop === 'scale') dPulse = 1 + wave;
        else if (anim.prop === 'open') dOpen = wave;
      } else if (anim.type === 'glance') {
        const period = Math.max(0.6, (anim.period ?? 4000) / 1000);
        const raw = Math.sin((t / period) * Math.PI * 2 + phase);
        // Dwell at each extreme instead of sweeping sinusoidally — the hold is
        // what reads as "looking around" rather than "swaying".
        const dwell = Math.sign(raw) * Math.pow(Math.abs(raw), 0.45) * amp;
        if (anim.prop === 'lookX') dx = dwell;
        else if (anim.prop === 'lookY' || anim.prop === 'y') dy = dwell;
        else if (anim.prop === 'x') dJitter = dwell;
      } else if (anim.type === 'jitter') {
        const speed = anim.speed ?? 8;
        const wave = (Math.sin(t * speed) + Math.sin(t * speed * 1.7 + phase)) * 0.5 * amp;
        const decayMs = anim.decay ?? 0;
        const envelope = decayMs > 0 ? Math.max(0, 1 - (t * 1000) / decayMs) : 1;
        const shaped = wave * envelope;
        if (anim.prop === 'x') dJitter = shaped;
        else if (anim.prop === 'rotate') dRot = shaped;
        else if (anim.prop === 'lookX') dx = shaped;
        else if (anim.prop === 'lookY') dy = shaped;
      } else if (anim.type === 'pulse') {
        const period = Math.max(0.2, (anim.period ?? 1000) / 1000);
        dPulse = 1 + Math.sin((t / period) * Math.PI * 2) * (anim.amp ?? 0.05);
      } else if (anim.type === 'blink') {
        const interval = Math.max(200, anim.interval ?? 1600) / 1000;
        const dur = Math.max(80, anim.dur ?? 700) / 1000;
        const offset = (anim.phaseMs ?? 0) / 1000;
        const local = ((t + offset) % interval) / dur;
        if (local <= 1 && anim.prop === 'open') {
          dOpen = 1 - Math.abs(local * 2 - 1);
        }
      }

      if (target === 'body') {
        jitter += dJitter;
        rot += dRot;
        if (dy) y += dy;
        if (dx) x += dx;
        if (dPulse !== 1) pulse *= dPulse;
      } else if (target === 'left') {
        leftX += dx;
        leftY += dy;
        leftOpen += dOpen;
      } else if (target === 'right') {
        rightX += dx;
        rightY += dy;
        rightOpen += dOpen;
      } else {
        x += dx;
        y += dy;
        if (dPulse !== 1) pulse *= dPulse;
        eyeOpenBoost += dOpen;
      }
    }

    animX.value = x;
    animY.value = y;
    animRot.value = rot;
    animJitterX.value = jitter;
    animPulse.value = pulse;
    animEyeOpen.value = eyeOpenBoost;
    animLeftX.value = leftX;
    animLeftY.value = leftY;
    animLeftOpen.value = leftOpen;
    animRightX.value = rightX;
    animRightY.value = rightY;
    animRightOpen.value = rightOpen;
  }, anims.length > 0);

  // --- Idle random glance ----------------------------------------------------
  const glanceIndex = useRef(0);
  useEffect(() => {
    if (spec.gaze === false) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      if (cancelled) return;
      glanceIndex.current = Math.floor(Math.random() * GLANCE_TARGETS.length);
      const target = GLANCE_TARGETS[glanceIndex.current];

      glanceX.value = withSpring(target.x, { damping: 18, stiffness: 160 });
      glanceY.value = withSpring(target.y, { damping: 18, stiffness: 160 });

      timer = setTimeout(() => {
        if (cancelled) return;
        glanceX.value = withSpring(target.x * 0.35, { damping: 18, stiffness: 140 });
        glanceY.value = withSpring(target.y * 0.35, { damping: 18, stiffness: 140 });
        timer = setTimeout(schedule, 500 + Math.random() * 900);
      }, 900 + Math.random() * 1000);
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [spec.gaze, glanceX, glanceY]);

  // --- Blink loop ------------------------------------------------------------
  useEffect(() => {
    if (spec.blinkMs === null) {
      blink.value = eyeFallbackOpenness < 0.2 ? 0.08 : 1;
      return;
    }

    const [minMs, maxMs] = spec.blinkMs ?? [3000, 6500];
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const closeOnce = () => {
      blink.value = withSequence(
        withTiming(0.06, { duration: 65, easing: REasing.in(REasing.quad) }),
        withTiming(1.08, { duration: 85, easing: REasing.out(REasing.quad) }),
        withTiming(1, { duration: 75 }),
      );
    };

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(() => {
        if (cancelled) return;
        closeOnce();
        if (Math.random() < 0.15) {
          setTimeout(() => {
            if (!cancelled) closeOnce();
          }, 140);
        }
        schedule();
      }, minMs + Math.random() * Math.max(1, maxMs - minMs));
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [spec.blinkMs, eyeFallbackOpenness, blink]);

  // --- Sleeping zzz ----------------------------------------------------------
  useEffect(() => {
    if (!spec.body.zzz) {
      zzzOpacity.value = withTiming(0, { duration: 300 });
      return;
    }
    zzzOpacity.value = withRepeat(
      withTiming(0.9, { duration: 1600, easing: REasing.inOut(REasing.ease) }),
      -1,
      true,
    );
  }, [spec.body.zzz, zzzOpacity]);

  useEffect(
    () => () => {
      if (pokeSmileTimer.current) clearTimeout(pokeSmileTimer.current);
      if (comboTimer.current) clearTimeout(comboTimer.current);
    },
    [],
  );

  // --- Tap boop + triple-tap spin/confetti -----------------------------------
  const bounce = useCallback(() => {
    const now = Date.now();
    tapTimesRef.current = [...tapTimesRef.current.filter((at) => now - at < 1200), now];
    const tripleTap = tapTimesRef.current.length >= 3;

    void Haptics.impactAsync(
      tripleTap ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light,
    );

    squashX.value = withSequence(
      withTiming(1.14, { duration: 80 }),
      withTiming(0.94, { duration: 100 }),
      withSpring(1, { damping: 14, stiffness: 220 }),
    );
    squashY.value = withSequence(
      withTiming(0.86, { duration: 85 }),
      withTiming(1.07, { duration: 105 }),
      withSpring(1, { damping: 14, stiffness: 220 }),
    );
    blink.value = withSequence(
      withTiming(1.25, { duration: 95 }),
      withTiming(1, { duration: 170 }),
    );

    setPokeSmile(true);
    if (pokeSmileTimer.current) clearTimeout(pokeSmileTimer.current);
    pokeSmileTimer.current = setTimeout(() => setPokeSmile(false), tripleTap ? 1800 : 1200);

    if (tripleTap) {
      tapTimesRef.current = [];
      setComboActive(true);
      setComboBurstKey((key) => key + 1);
      yaw.value = 0;
      yaw.value = withDelay(
        40,
        withTiming(TAU, { duration: 900, easing: REasing.inOut(REasing.cubic) }),
      );
      if (comboTimer.current) clearTimeout(comboTimer.current);
      comboTimer.current = setTimeout(() => setComboActive(false), 1900);
    }
  }, [blink, squashX, squashY, yaw]);

  // --- Animated styles -------------------------------------------------------
  const bodyStyle = useAnimatedStyle(() => {
    const baseRotate = spec.body.rotate ?? 0;
    // Eyes lead the turn and the head follows a few degrees behind, which is
    // what makes the glance feel like a head movement rather than a decal.
    const headTilt = glanceX.value * 0.85;
    return {
      transform: [
        {
          translateX:
            (animJitterX.value + glanceX.value * 0.22 + rejectShake.value * 0.35) * unit,
        },
        { translateY: ((spec.body.y ?? 0) + glanceY.value * 0.18) * unit },
        { scaleX: squashX.value },
        { scaleY: squashY.value * breath.value * (spec.body.scale ?? 1) },
        { rotate: `${baseRotate + animRot.value + headTilt + rejectShake.value}deg` },
      ],
    };
  });

  const eyeStyle = useAnimatedStyle(() => {
    const yawCos = Math.cos(yaw.value);
    const yawSin = Math.sin(yaw.value);
    // Longitude projection: the pair slides to the edge and compresses as the
    // sphere turns; at the back it disappears behind the body.
    const x = glanceX.value + animX.value + yawSin * 26;
    const y = glanceY.value + animY.value;
    const gazeSquash = 1 - Math.min(0.14, Math.abs(glanceX.value + animX.value) * 0.012);
    const yawSquash = Math.max(0.05, Math.abs(yawCos));
    const pulse = animPulse.value;
    const open = Math.max(0.06, Math.min(1.35, blink.value + animEyeOpen.value * 0.35));

    return {
      opacity: yawCos > 0.06 ? 1 : 0,
      transform: [
        { translateX: x * unit },
        { translateY: y * unit },
        { scaleX: gazeSquash * yawSquash * pulse },
        { scaleY: open * pulse },
      ],
    };
  });

  // The specular highlight tracks the yaw spin; without it a symmetric sphere
  // looks identical at every angle and the turn is invisible.
  const specularProps = useAnimatedProps(() => {
    const yawCos = Math.cos(yaw.value);
    return {
      cx: 34 + Math.sin(yaw.value) * 11,
      opacity: 0.55 + 0.45 * Math.max(0, yawCos),
    };
  });

  const alertProps = useAnimatedProps(() => ({ fillOpacity: alertFlash.value }));

  const groundShadowStyle = useAnimatedStyle(() => {
    const squash = 2 - breath.value;
    return {
      transform: [{ scaleX: squash }],
      opacity: 0.1 * (2 - breath.value),
    };
  });

  const zzzStyle = useAnimatedStyle(() => ({ opacity: zzzOpacity.value }));

  const eyeColors: EyeColors = {
    catchlight: shades.highlight,
    pupil: shades.deepest,
  };

  return (
    <View style={[styles.root, { width: size, height: size }]}>
      <Reanimated.View style={[styles.groundShadow, groundShadowStyle]} pointerEvents="none" />

      <Reanimated.View style={[styles.stage, bodyStyle]} pointerEvents="none">
        {/* Layer 1 — the half of the ribbons that passes behind the sphere. */}
        {showOrbit || showRibbons ? (
          <Svg style={canvasStyle} viewBox={`${VIEW_MIN} ${VIEW_MIN} ${VIEW_SPAN} ${VIEW_SPAN}`}>
            <Defs>
              <LinearGradient id={`${uid}-ba`} x1="0%" y1="0%" x2="100%" y2="0%">
                <Stop offset="0%" stopColor="#38BDF8" />
                <Stop offset="28%" stopColor="#818CF8" />
                <Stop offset="56%" stopColor="#E879F9" />
                <Stop offset="82%" stopColor="#FB7185" />
                <Stop offset="100%" stopColor="#FBBF24" />
              </LinearGradient>
              <LinearGradient id={`${uid}-bb`} x1="100%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#06D6A0" />
                <Stop offset="50%" stopColor="#38BDF8" />
                <Stop offset="100%" stopColor="#A855F7" />
              </LinearGradient>
            </Defs>

            {showOrbit ? (
              <Ribbon
                phase={ribbonPhase}
                gradientId={`${uid}-ba`}
                layer="back"
                rx={54}
                ry={15}
                cy={27}
                tiltDeg={-12}
                arc={Math.PI * 1.15}
                width={4.6}
                opacity={0.7}
              />
            ) : null}

            {showRibbons ? (
              <>
                <Ribbon
                  phase={ribbonPhase}
                  gradientId={`${uid}-ba`}
                  layer="back"
                  rx={56}
                  ry={21}
                  cy={50}
                  tiltDeg={-24}
                  arc={Math.PI * 1.1}
                  width={5.2}
                  opacity={0.76}
                />
                <Ribbon
                  phase={ribbonPhase}
                  gradientId={`${uid}-bb`}
                  layer="back"
                  rx={54}
                  ry={19}
                  cy={52}
                  tiltDeg={22}
                  arc={Math.PI * 0.95}
                  width={4.4}
                  opacity={0.68}
                  phaseOffset={0.5}
                />
              </>
            ) : null}
          </Svg>
        ) : null}

        {/* Layer 2 — the sphere itself. */}
        <Svg style={canvasStyle} viewBox={`${VIEW_MIN} ${VIEW_MIN} ${VIEW_SPAN} ${VIEW_SPAN}`}>
          <Defs>
            <RadialGradient id={`${uid}-body`} cx="33%" cy="28%" r="76%">
              <Stop offset="0" stopColor={shades.highlight} />
              <Stop offset="0.38" stopColor={shades.light} />
              <Stop offset="0.72" stopColor={shades.base} />
              <Stop offset="1" stopColor={shades.dark} />
            </RadialGradient>
            <RadialGradient id={`${uid}-spec`} cx="30%" cy="24%" r="26%">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.76} />
              <Stop offset="0.55" stopColor="#FFFFFF" stopOpacity={0.18} />
              <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
            </RadialGradient>
          </Defs>

          <Circle cx={50} cy={50} r={SPHERE_R} fill={`url(#${uid}-body)`} />

          {/* Terminator crescent on the lower-right edge. */}
          <Path
            d="M50 4 A46 46 0 0 1 50 96 A46 46 0 0 0 50 4"
            fill={shades.deepest}
            fillOpacity={0.28}
          />

          {/* Lit rim. */}
          <Path
            d="M50 4 A46 46 0 0 0 50 96"
            fill="none"
            stroke={shades.highlight}
            strokeOpacity={0.46}
            strokeWidth={1.6}
          />

          {/* Top-left specular catchlight; slides with the yaw spin. */}
          <AnimatedEllipse
            cx={34}
            cy={25}
            rx={17}
            ry={11}
            fill={`url(#${uid}-spec)`}
            animatedProps={specularProps}
          />

          {/* Error alert flash. */}
          <AnimatedCircle cx={50} cy={50} r={SPHERE_R} fill="#FFFFFF" animatedProps={alertProps} />

          {/* Shy / happy cheek blush. */}
          {showBlush ? (
            <G opacity={spec.id === '14' ? 0.55 : 0.3}>
              <Ellipse cx={27} cy={57} rx={6.5} ry={3.6} fill="#FF7A99" />
              <Ellipse cx={73} cy={57} rx={6.5} ry={3.6} fill="#FF7A99" />
            </G>
          ) : null}
        </Svg>

        {/* Layer 3 — the near half of the ribbons, drawn over the sphere. */}
        {showOrbit || showRibbons ? (
          <Svg style={canvasStyle} viewBox={`${VIEW_MIN} ${VIEW_MIN} ${VIEW_SPAN} ${VIEW_SPAN}`}>
            <Defs>
              <LinearGradient id={`${uid}-fa`} x1="0%" y1="0%" x2="100%" y2="0%">
                <Stop offset="0%" stopColor="#38BDF8" />
                <Stop offset="28%" stopColor="#818CF8" />
                <Stop offset="56%" stopColor="#E879F9" />
                <Stop offset="82%" stopColor="#FB7185" />
                <Stop offset="100%" stopColor="#FBBF24" />
              </LinearGradient>
              <LinearGradient id={`${uid}-fb`} x1="100%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#06D6A0" />
                <Stop offset="50%" stopColor="#38BDF8" />
                <Stop offset="100%" stopColor="#A855F7" />
              </LinearGradient>
            </Defs>

            {showOrbit ? (
              <Ribbon
                phase={ribbonPhase}
                gradientId={`${uid}-fa`}
                layer="front"
                rx={54}
                ry={15}
                cy={27}
                tiltDeg={-12}
                arc={Math.PI * 1.15}
                width={5}
                opacity={0.95}
              />
            ) : null}

            {showRibbons ? (
              <>
                <Ribbon
                  phase={ribbonPhase}
                  gradientId={`${uid}-fa`}
                  layer="front"
                  rx={56}
                  ry={21}
                  cy={50}
                  tiltDeg={-24}
                  arc={Math.PI * 1.1}
                  width={5.6}
                  opacity={0.97}
                />
                <Ribbon
                  phase={ribbonPhase}
                  gradientId={`${uid}-fb`}
                  layer="front"
                  rx={54}
                  ry={19}
                  cy={52}
                  tiltDeg={22}
                  arc={Math.PI * 0.95}
                  width={4.8}
                  opacity={0.92}
                  phaseOffset={0.5}
                />
              </>
            ) : null}
          </Svg>
        ) : null}

        {/* Layer 4 — face. Kept above the front ribbons so hardware never
            covers the eyes. */}
        <Reanimated.View style={[canvasStyle, eyeStyle]} pointerEvents="none">
          <Svg width="100%" height="100%" viewBox={`${VIEW_MIN} ${VIEW_MIN} ${VIEW_SPAN} ${VIEW_SPAN}`}>
            <AnimatedEye
              geometry={leftEye}
              variant={activeVariant}
              isLeft
              colors={eyeColors}
              dx={animLeftX}
              dy={animLeftY}
              open={animLeftOpen}
            />
            <AnimatedEye
              geometry={rightEye}
              variant={activeVariant}
              isLeft={false}
              colors={eyeColors}
              dx={animRightX}
              dy={animRightY}
              open={animRightOpen}
            />
          </Svg>
        </Reanimated.View>

        {/* Layer 5 — confetti on top of everything. */}
        <Svg style={canvasStyle} viewBox={`${VIEW_MIN} ${VIEW_MIN} ${VIEW_SPAN} ${VIEW_SPAN}`}>
          <ConfettiBurst active={showConfetti} burstKey={confettiKey + comboBurstKey} />
        </Svg>
      </Reanimated.View>

      {/* Sleep glyph lives outside the body so it isn't tilted by the head. */}
      {spec.body.zzz ? (
        <Reanimated.View style={[styles.zzz, zzzStyle]} pointerEvents="none">
          <Svg width="28" height="22" viewBox="0 0 28 22">
            <SvgZzz x={2} y={14} opacity={1} />
          </Svg>
        </Reanimated.View>
      ) : null}

      {/* Touch target: drag to lead the gaze, tap to boop, triple-tap to spin. */}
      <View
        style={StyleSheet.absoluteFill}
        onStartShouldSetResponder={() => interactive}
        onResponderGrant={() => {
          pointerActive.value = 1;
          setPressed(true);
        }}
        onResponderMove={(event) => {
          if (!interactive || spec.gaze === false) return;
          const { locationX, locationY } = event.nativeEvent;
          const nx = Math.max(-1, Math.min(1, (locationX / size - 0.5) * 2));
          const ny = Math.max(-1, Math.min(1, (locationY / size - 0.5) * 2));
          glanceX.value = withSpring(nx * 10, { damping: 20, stiffness: 220 });
          glanceY.value = withSpring(ny * 8, { damping: 20, stiffness: 220 });
        }}
        onResponderRelease={() => {
          pointerActive.value = 0;
          if (pressed) bounce();
          setPressed(false);
        }}
        onResponderTerminate={() => {
          pointerActive.value = 0;
          setPressed(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { overflow: 'visible' },
  stage: { flex: 1, overflow: 'visible' },
  zzz: { position: 'absolute', top: -2, right: -4, width: 28, height: 22 },
  groundShadow: {
    position: 'absolute',
    left: '26%',
    right: '26%',
    bottom: '3%',
    height: '5%',
    backgroundColor: '#000000',
    borderRadius: 999,
  },
});
