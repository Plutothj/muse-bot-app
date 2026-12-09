import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing as REasing,
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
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

/** Emotions that read as "smiling" get arc eyes instead of solid ovals. */
const SMILE_IDS = new Set(['10', '33', '19']);

/**
 * Natural resting points the eyes drift between when nothing else is
 * happening. Coordinates are in the 0..100 viewBox space.
 *
 * Amplitudes are deliberately larger than the per-emotion `anims` sine: this is
 * the layer that reads as "the orb is turning its head to look around".
 */
const GLANCE_TARGETS = [
  { x: 0, y: 0 }, // look at you
  { x: 13, y: -3 }, // turn right
  { x: -13, y: -4 }, // turn left
  { x: 7, y: 5 }, // look down-right
  { x: -7, y: 4 }, // look down-left
  { x: 2, y: -9 }, // look up, thinking
];

type EyeGeometry = { cx: number; cy: number; rx: number; ry: number };

function eyeGeometry(
  cx: number,
  side: EmotionEyeSide | undefined,
  base: EmotionEyeSide | undefined,
  fallbackOpenness: number,
): EyeGeometry {
  const merged = { ...(base ?? {}), ...(side ?? {}) };
  const openness = merged.open ?? fallbackOpenness;
  const rx = 5.2 * (merged.scaleX ?? 1) * (0.92 + openness * 0.08);
  const ry = 7.4 * (merged.scaleY ?? 1) * openness;
  return {
    cx: cx + (merged.x ?? 0) + (merged.lookX ?? 0) * 0.6,
    cy: 47 + (merged.y ?? 0) + (merged.lookY ?? 0) * 0.6,
    rx: Math.max(0.6, rx),
    ry: Math.max(0.5, ry),
  };
}

function EyeMark({ geometry, smile }: { geometry: EyeGeometry; smile: boolean }) {
  const { cx, cy, rx, ry } = geometry;
  if (smile) {
    // An upturned arc: the classic closed-happy-eye shape.
    return (
      <Path
        d={`M${cx - rx} ${cy + ry * 0.45} Q${cx} ${cy - ry * 0.75} ${cx + rx} ${cy + ry * 0.45}`}
        stroke="#FFFFFF"
        strokeWidth={2.4}
        strokeLinecap="round"
        fill="none"
      />
    );
  }
  return <Ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="#FFFFFF" />;
}

const AnimatedCircle = Reanimated.createAnimatedComponent(Circle);
const AnimatedG = Reanimated.createAnimatedComponent(G);

/**
 * One eye, with its own UI-thread offset and openness.
 *
 * Uses an animated `G` so the geometry (which is computed in the 100×100
 * viewBox space) can be shifted without re-rendering React: `translate` and
 * `scale` are SVG presentation attributes, driven straight from shared values.
 */
function AnimatedEye({
  geometry,
  smile,
  dx,
  dy,
  open,
  unit,
}: {
  geometry: EyeGeometry;
  smile: boolean;
  dx: { value: number };
  dy: { value: number };
  open: { value: number };
  unit: number;
}) {
  const animatedProps = useAnimatedProps(() => {
    // Additive offset; a neutral state leaves it at 0. Clamped so a negative
    // contribution cannot invert the eye (see eyeStyle for the same guard).
    const scaleY = Math.max(0.08, 1 + open.value * 0.35);
    return {
      translateX: dx.value * unit,
      translateY: dy.value * unit,
      scale: scaleY,
      // SVG scale is around the origin, so anchor it on the eye's own centre.
      originX: geometry.cx,
      originY: geometry.cy,
    };
  });

  return (
    <AnimatedG animatedProps={animatedProps}>
      <EyeMark geometry={geometry} smile={smile} />
    </AnimatedG>
  );
}

/**
 * Spinning dashed arc for the working/thinking states.
 *
 * Rotation runs on the UI thread; a JS-driven tick would re-render the whole
 * header 60x/s just to move a ring.
 */
function OrbitArc() {
  const angle = useSharedValue(0);
  useEffect(() => {
    angle.value = withRepeat(withTiming(360, { duration: 2400, easing: REasing.linear }), -1, false);
  }, [angle]);
  const animatedProps = useAnimatedProps(() => ({ rotation: angle.value, originX: 50, originY: 50 }));
  return (
    <AnimatedCircle
      cx={50}
      cy={50}
      r={41}
      fill="none"
      stroke="#FFFFFF"
      strokeOpacity={0.55}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeDasharray="46 212"
      animatedProps={animatedProps}
    />
  );
}

/**
 * Curling ribbon that orbits the sphere on 任务完成 (33).
 *
 * `body.ribbons` was declared in the emotion table but never rendered, so the
 * table's description ("自旋甩彩带") described motion that did not exist. Two
 * sine-modulated arcs give the impression of a ribbon spiralling around the
 * ball; both run on the UI thread with the rest of the orb.
 */
function RibbonSwirl({ strength }: { strength: number }) {
  const phase = useSharedValue(0);
  useEffect(() => {
    phase.value = withRepeat(withTiming(1, { duration: 2600, easing: REasing.linear }), -1, false);
  }, [phase]);

  const animProps = useAnimatedProps(() => ({
    rotation: phase.value * 360,
    originX: 50,
    originY: 50,
  }));

  return (
    <AnimatedG animatedProps={animProps} opacity={strength}>
      {/* Two offset arcs read as a ribbon rather than a plain ring. */}
      <Path
        d="M12 46 A40 40 0 0 1 88 40"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.7}
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeDasharray="30 150"
      />
      <Path
        d="M88 56 A40 40 0 0 1 14 60"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.42}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray="22 158"
      />
    </AnimatedG>
  );
}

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
    return {
      index,
      inner: 50 + Math.cos(angle) * 49,
      innerY: 50 + Math.sin(angle) * 49,
      outer: 50 + Math.cos(angle) * 56,
      outerY: 50 + Math.sin(angle) * 56,
    };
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
  // Emotions carry their own tint (error red, sleep cream, shy pink). That
  // colour was declared in the table but never applied, so every state rendered
  // as the same blue ball and the expression change was invisible.
  const shades = orbShades(spec.body.color ?? color);
  const [uid] = useState(() => `mb${(gradientSeed += 1)}`);
  const [pressed, setPressed] = useState(false);

  // A poke briefly forces the happy-eye arc even on neutral emotions.
  const [pokeSmile, setPokeSmile] = useState(false);
  const pokeSmileTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const smile = SMILE_IDS.has(spec.id) || pokeSmile;
  const eyeFallbackOpenness = spec.openness ?? 1;
  const leftEye = eyeGeometry(38.5, spec.eyes.left ?? spec.eyes.both, spec.eyes.both, eyeFallbackOpenness);
  const rightEye = eyeGeometry(61.5, spec.eyes.right ?? spec.eyes.both, spec.eyes.both, eyeFallbackOpenness);

  // ---------------------------------------------------------------------------
  // Shared values — every animation below is driven on the UI thread. Nothing
  // here triggers a React re-render, which matters because the header orb is
  // mounted for the whole session.
  // ---------------------------------------------------------------------------

  /** Breathing scale, 1 → 1 + amplitude. */
  const breath = useSharedValue(1);
  /** Random-glance target offsets (viewBox units). */
  const glanceX = useSharedValue(0);
  const glanceY = useSharedValue(0);
  /** Contributions coming from the emotion's declarative `anims` table. */
  const animX = useSharedValue(0);
  const animY = useSharedValue(0);
  const animRot = useSharedValue(0);
  const animJitterX = useSharedValue(0);
  const animPulse = useSharedValue(1);
  /** Per-eye "lighting up" contribution from `blink` anims (加载苏醒). */
  const animEyeOpen = useSharedValue(0);
  /** Offsets for anims whose `target` is `left` / `right` (one eye at a time). */
  const animLeftX = useSharedValue(0);
  const animLeftY = useSharedValue(0);
  const animLeftOpen = useSharedValue(0);
  const animRightX = useSharedValue(0);
  const animRightY = useSharedValue(0);
  const animRightOpen = useSharedValue(0);
  /** 1 = open, ~0.06 = closed. */
  const blink = useSharedValue(1);
  /** Tap squash & stretch. */
  const squashX = useSharedValue(1);
  const squashY = useSharedValue(1);
  /** 1 while the finger is dragging the gaze, so idle glancing yields. */
  const pointerActive = useSharedValue(0);
  const zzzOpacity = useSharedValue(0);

  const unit = size / 100;

  /**
   * Emotion swap cue. Without it the face geometry snaps between expressions
   * and the change is easy to miss at header size; a small squash on entry
   * makes every transition read as "the orb reacted".
   */
  const lastEmotionRef = useRef(spec.id);
  useEffect(() => {
    if (lastEmotionRef.current === spec.id) return;
    lastEmotionRef.current = spec.id;
    squashX.value = withSequence(withTiming(1.1, { duration: 90 }), withTiming(1, { duration: 220 }));
    squashY.value = withSequence(withTiming(0.92, { duration: 90 }), withTiming(1, { duration: 220 }));
  }, [spec.id, squashX, squashY]);

  // --- breathing -------------------------------------------------------------
  useEffect(() => {
    const amplitude = Math.max(0.004, spec.body.breathe ?? 0.012);
    breath.value = withRepeat(
      withTiming(1 + amplitude * 3, {
        duration: 2200,
        easing: REasing.inOut(REasing.ease),
      }),
      -1,
      true,
    );
  }, [breath, spec.body.breathe]);

  // --- declarative anims (sine / scan / jitter / pulse) ----------------------
  // The 32 emotion entries each carry an `anims` list describing how they move
  // (glance, scan, jitter, pulse). These were previously declared but never
  // executed, which is why the orb read as a static sticker.
  const anims = spec.anims;
  useFrameCallback((info) => {
    if (anims.length === 0) {
      animX.value = 0;
      animY.value = 0;
      animRot.value = 0;
      animJitterX.value = 0;
      animPulse.value = 1;
      return;
    }

    const t = (info.timestamp ?? 0) / 1000;
    let x = 0;
    let y = 0;
    let rot = 0;
    let jitter = 0;
    let pulse = 1;
    /** Lighting-up value from `blink` anims (加载苏醒), applied per eye. */
    let eyeOpenBoost = 0;
    /** Per-eye offsets for anims whose `target` is `left` / `right`. */
    let leftX = 0;
    let leftY = 0;
    let leftOpen = 0;
    let rightX = 0;
    let rightY = 0;
    let rightOpen = 0;

    for (const anim of anims) {
      const amp = anim.amp ?? 0;
      const phase = anim.phase ?? 0;

      // `target` decides which layer an anim drives. It was never read, so the
      // per-eye anims in 05 加载苏醒 / 20 困惑 / 36 联网加载 were applied to both
      // eyes at once and their whole point (one eye at a time) was lost.
      const target = anim.target ?? 'eyes';

      // Resolved once per anim so the branches below stay readable. `dPulse` is
      // a multiplier (1 = unchanged); `dScale` is an additive offset used by the
      // `scale` prop.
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
        else if (anim.prop === 'lookY') dy = wave;
        else if (anim.prop === 'y') dy = wave;
        else if (anim.prop === 'x') dJitter = wave;
        else if (anim.prop === 'rotate') dRot = wave;
        else if (anim.prop === 'scale') dPulse = 1 + wave;
        else if (anim.prop === 'open') dOpen = wave;
      } else if (anim.type === 'glance') {
        // 待机放空 and 开心 both lead with a `glance`: hold on one side, then
        // swing to the other. It was simply missing from this switch, so the
        // idle orb's primary motion was discarded and every glance-only state
        // looked frozen while its (much smaller) sine ran.
        const period = Math.max(0.6, (anim.period ?? 4000) / 1000);
        // A smooth -1..1 hold curve: dwell at each extreme instead of sweeping
        // sinusoidally, which is what reads as "looking around".
        const raw = Math.sin((t / period) * Math.PI * 2 + phase);
        const dwell = Math.sign(raw) * Math.pow(Math.abs(raw), 0.45) * amp;
        if (anim.prop === 'lookX') dx = dwell;
        else if (anim.prop === 'lookY') dy = dwell;
        else if (anim.prop === 'x') dJitter = dwell;
        else if (anim.prop === 'y') dy = dwell;
      } else if (anim.type === 'jitter') {
        const speed = anim.speed ?? 8;
        // Two out-of-phase waves approximate a jitter without a random source.
        const wave = (Math.sin(t * speed) + Math.sin(t * speed * 1.7 + phase)) * 0.5 * amp;
        // `decay` fades a jitter out over time — 07 抖动唤醒 and 34 出错 use it
        // so the shake stops instead of buzzing forever. Unimplemented until
        // now, which made those states twitch indefinitely.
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
        // 加载苏醒 (05) / 联网加载 (36) light the eyes up alternately. `phaseMs`
        // offsets the second eye so the two never move together.
        const interval = Math.max(200, anim.interval ?? 1600) / 1000;
        const dur = Math.max(80, anim.dur ?? 700) / 1000;
        const offset = (anim.phaseMs ?? 0) / 1000;
        const local = ((t + offset) % interval) / dur;
        if (local <= 1 && anim.prop === 'open') {
          // 0 → 1 → 0 triangle: open, then close again.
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
        // Additive, not max: 15 疲惫 drives `open` through a sine whose negative
        // half is the eyelid sinking, and clamping at 0 discarded it.
        leftOpen += dOpen;
      } else if (target === 'right') {
        rightX += dx;
        rightY += dy;
        rightOpen += dOpen;
      } else {
        // `eyes`: both eyes move together, which is the default.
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

  // --- random glance state machine ------------------------------------------
  // Runs on the JS thread but only *schedules* springs; the movement itself is
  // interpolated by Reanimated on the UI thread.
  const glanceIndex = useRef(0);
  useEffect(() => {
    if (spec.gaze === false) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      if (cancelled) return;
      // Walk the target list with a little randomness so the rhythm never
      // feels metronomic.
      glanceIndex.current = Math.floor(Math.random() * GLANCE_TARGETS.length);
      const target = GLANCE_TARGETS[glanceIndex.current];

      glanceX.value = withSpring(target.x, { damping: 18, stiffness: 160 });
      glanceY.value = withSpring(target.y, { damping: 18, stiffness: 160 });

      // Hold, then drift back toward the viewer before the next glance.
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

  // --- blink loop ------------------------------------------------------------
  useEffect(() => {
    if (spec.blinkMs === null) {
      // Emotion wants the lids held at a fixed openness.
      blink.value = eyeFallbackOpenness < 0.2 ? 0.08 : 1;
      return;
    }

    const [minMs, maxMs] = spec.blinkMs ?? [3000, 6500];
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const closeOnce = () => {
      // Fast close, slight overshoot on the way back open — reads as physical.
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
        // Roughly one blink in seven is a double blink.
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

  // --- sleeping zzz ----------------------------------------------------------
  useEffect(() => {
    if (!spec.body.zzz) {
      zzzOpacity.value = withTiming(0, { duration: 300 });
      return;
    }
    zzzOpacity.value = withRepeat(
      withTiming(0.85, { duration: 1600, easing: REasing.inOut(REasing.ease) }),
      -1,
      true,
    );
  }, [spec.body.zzz, zzzOpacity]);

  useEffect(
    () => () => {
      if (pokeSmileTimer.current) clearTimeout(pokeSmileTimer.current);
    },
    [],
  );

  // --- tap: haptic + squash & stretch ---------------------------------------
  const bounce = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    squashX.value = withSequence(
      withTiming(1.12, { duration: 85 }),
      withTiming(0.95, { duration: 105 }),
      withTiming(1, { duration: 125 }),
    );
    squashY.value = withSequence(
      withTiming(0.88, { duration: 90 }),
      withTiming(1.06, { duration: 110 }),
      withTiming(1, { duration: 130 }),
    );
    // Eyes widen briefly — the classic "boop" reaction.
    blink.value = withSequence(
      withTiming(1.25, { duration: 100 }),
      withTiming(1, { duration: 180 }),
    );
    // Turn the eye pair into happy arcs for a beat, then relax back.
    setPokeSmile(true);
    if (pokeSmileTimer.current) clearTimeout(pokeSmileTimer.current);
    pokeSmileTimer.current = setTimeout(() => setPokeSmile(false), 1200);
  }, [blink, squashX, squashY]);



  // --- styles ----------------------------------------------------------------
  const bodyStyle = useAnimatedStyle(() => {
    const baseRotate = spec.body.rotate ?? 0;
    // Eyes leading the turn tug the whole head a few degrees behind them —
    // this eye/head coupling is what sells the "turning" illusion.
    const headTilt = glanceX.value * 0.85;
    return {
      transform: [
        { translateX: (animJitterX.value + glanceX.value * 0.22) * unit },
        { translateY: ((spec.body.y ?? 0) + glanceY.value * 0.18) * unit },
        { scaleX: squashX.value },
        { scaleY: squashY.value * breath.value * (spec.body.scale ?? 1) },
        { rotate: `${baseRotate + animRot.value + headTilt}deg` },
      ],
    };
  });

  const eyeStyle = useAnimatedStyle(() => {
    const x = glanceX.value + animX.value;
    const y = glanceY.value + animY.value;
    // Foreshortening: looking to one side compresses the eye pair slightly,
    // which is what sells the "sphere turning" illusion.
    const squash = 1 - Math.min(0.12, Math.abs(x) * 0.012);
    const pulse = animPulse.value;
    // `blink` anims (加载苏醒) add a per-eye opening on top of the normal
    // blink value; neutral states leave animEyeOpen at 0. Clamped at both ends:
    // 15 疲惫 drives it negative (eyelids sinking) and a negative scaleY would
    // flip the eye inside out.
    const open = Math.max(0.06, Math.min(1.35, blink.value + animEyeOpen.value * 0.35));
    return {
      transform: [
        { translateX: x * unit },
        { translateY: y * unit },
        { scaleX: squash * pulse },
        { scaleY: open * pulse },
      ],
    };
  });

  const groundShadowStyle = useAnimatedStyle(() => {
    // Counter-scale the shadow against the inhale so the orb looks like it is
    // lifting off the surface rather than just growing.
    const squash = 2 - breath.value;
    return {
      transform: [{ scaleX: squash }],
      opacity: 0.09 * (2 - breath.value),
    };
  });

  const zzzStyle = useAnimatedStyle(() => ({ opacity: zzzOpacity.value }));

  return (
    <View style={{ width: size, height: size }}>
      <Reanimated.View style={[styles.groundShadow, groundShadowStyle]} pointerEvents="none" />
      <Reanimated.View style={[{ flex: 1 }, bodyStyle]}>
        {/* Sphere, shadow and highlight. Eyes live in their own layer so they
            can move independently of the body's rotation. */}
        <Svg width="100%" height="100%" viewBox="0 0 100 100">
          <Defs>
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


          {spec.body.confetti ? <Confetti strength={spec.body.confetti} /> : null}

          <Circle cx={50} cy={50} r={46} fill={`url(#${uid}-body)`} />

          {/* Terminator crescent on the lower-right edge. */}
          <Path
            d="M50 4 A46 46 0 0 1 50 96 A46 46 0 0 0 50 4"
            fill={shades.deepest}
            fillOpacity={0.26}
          />

          {/* Lit rim. */}
          <Path
            d="M50 4 A46 46 0 0 0 50 96"
            fill="none"
            stroke={shades.highlight}
            strokeOpacity={0.42}
            strokeWidth={1.4}
          />

          <Ellipse cx={34} cy={25} rx={17} ry={11} fill={`url(#${uid}-spec)`} />

          {/* Agent working states: orbiting arc. The arc spins on the UI thread
              so 思考中 / 执行中 read as alive even when nothing else moves. */}
          {spec.body.orbit ? <OrbitArc /> : null}
          {/* 33 任务完成: the ribbon the table describes. */}
          {spec.body.ribbons ? <RibbonSwirl strength={spec.body.ribbons} /> : null}
        </Svg>

        {/* Face layer: translated/squashed independently for the 3D turn.
            Each eye is its own view so anims whose `target` is `left` / `right`
            can move one eye at a time (05 加载苏醒, 20 困惑, 36 联网加载). The
            shared `eyeStyle` still drives the pair movement. */}
        <Reanimated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, eyeStyle]}>
          <Svg width="100%" height="100%" viewBox="0 0 100 100">
            <AnimatedEye
              geometry={leftEye}
              smile={smile}
              dx={animLeftX}
              dy={animLeftY}
              open={animLeftOpen}
              unit={unit}
            />
            <AnimatedEye
              geometry={rightEye}
              smile={smile}
              dx={animRightX}
              dy={animRightY}
              open={animRightOpen}
              unit={unit}
            />
          </Svg>
        </Reanimated.View>
      </Reanimated.View>

      {/* Sleep glyph lives outside the body so it isn't tilted by the head. */}
      {spec.body.zzz ? (
        <Reanimated.View style={[styles.zzz, zzzStyle]} pointerEvents="none">
          <Svg width="28" height="22" viewBox="0 0 28 22">
            <SvgZzz x={2} y={14} opacity={1} />
          </Svg>
        </Reanimated.View>
      ) : null}

      {/* Touch target: drag to lead the gaze, tap to bounce. */}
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
          // Drag pulls the gaze around; cancel any in-flight glance spring.
          glanceX.value = withSpring(nx * 9, { damping: 20, stiffness: 220 });
          glanceY.value = withSpring(ny * 7, { damping: 20, stiffness: 220 });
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
  zzz: { position: 'absolute', top: 2, right: 2, width: 28, height: 22 },
  groundShadow: {
    position: 'absolute',
    left: '26%',
    right: '26%',
    bottom: '2%',
    height: '5%',
    backgroundColor: '#000000',
    borderRadius: 999,
  },
});
