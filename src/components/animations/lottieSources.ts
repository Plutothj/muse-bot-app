/**
 * Inline Lottie animations.
 *
 * Kept as plain objects instead of `.json` assets: these are three small
 * shapes, and shipping them inline means no bundler asset pipeline, no missing
 * file at runtime, and they can be parameterised by colour at the call site
 * (Lottie colour overrides are keyed by layer name).
 *
 * Shape rules used throughout: 120x120 canvas, 60fps, short (0.6-1.1s), and
 * every animation ends on a holdable frame so `progress={1}` reads as "done"
 * even if playback is skipped.
 */

type LottieLayer = Record<string, unknown>;

type LottieAnimation = {
  v: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  nm: string;
  ddd: number;
  assets: unknown[];
  layers: LottieLayer[];
};

/** A tick drawn as a stroked path that trims from 0 to full. */
export const CHECK_ANIMATION: LottieAnimation = {
  v: '5.7.4',
  fr: 60,
  ip: 0,
  op: 36,
  w: 120,
  h: 120,
  nm: 'check',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'check',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 62, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          it: [
            {
              ty: 'sh',
              ks: {
                a: 0,
                k: {
                  i: [[0, 0], [0, 0], [0, 0]],
                  o: [[0, 0], [0, 0], [0, 0]],
                  v: [[-22, 0], [-6, 16], [24, -18]],
                  c: false,
                },
              },
              nm: 'path',
            },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 100 },
              w: { a: 0, k: 9 },
              lc: 2,
              lj: 2,
              nm: 'stroke',
            },
            {
              ty: 'tm',
              s: { a: 0, k: 0 },
              e: {
                a: 1,
                k: [
                  { t: 0, s: [0], i: { x: [0.6], y: [1] }, o: { x: [0.4], y: [0] } },
                  { t: 26, s: [100] },
                ],
              },
              o: { a: 0, k: 0 },
              m: 1,
              nm: 'trim',
            },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, nm: 'tr' },
          ],
          nm: 'group',
        },
      ],
      ip: 0,
      op: 36,
      st: 0,
      bm: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'ring',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [0], i: { x: [0.5], y: [1] }, o: { x: [0.5], y: [0] } },
            { t: 6, s: [55] },
            { t: 36, s: [0] },
          ],
        },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 62, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [60, 60, 100], i: { x: [0.2, 0.2, 0.2], y: [1, 1, 1] }, o: { x: [0.8, 0.8, 0.8], y: [0, 0, 0] } },
            { t: 30, s: [140, 140, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          it: [
            { ty: 'el', s: { a: 0, k: [70, 70] }, p: { a: 0, k: [0, 0] }, nm: 'ellipse' },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 100 },
              w: { a: 0, k: 4 },
              lc: 1,
              lj: 1,
              nm: 'stroke',
            },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, nm: 'tr' },
          ],
          nm: 'group',
        },
      ],
      ip: 0,
      op: 36,
      st: 0,
      bm: 0,
    },
  ],
};

/** A cross that trims in, plus a small shake of the whole group. */
export const ERROR_ANIMATION: LottieAnimation = {
  v: '5.7.4',
  fr: 60,
  ip: 0,
  op: 42,
  w: 120,
  h: 120,
  nm: 'error',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'cross',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: {
          a: 1,
          k: [
            { t: 0, s: [0], i: { x: [0.5], y: [1] }, o: { x: [0.5], y: [0] } },
            { t: 4, s: [-6] },
            { t: 10, s: [5] },
            { t: 16, s: [-3] },
            { t: 22, s: [0] },
          ],
        },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          it: [
            {
              ty: 'sh',
              ks: {
                a: 0,
                k: {
                  i: [[0, 0], [0, 0]],
                  o: [[0, 0], [0, 0]],
                  v: [[-18, -18], [18, 18]],
                  c: false,
                },
              },
              nm: 'diag1',
            },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 100 },
              w: { a: 0, k: 9 },
              lc: 2,
              lj: 2,
              nm: 'stroke',
            },
            {
              ty: 'tm',
              s: { a: 0, k: 0 },
              e: {
                a: 1,
                k: [
                  { t: 0, s: [0], i: { x: [0.6], y: [1] }, o: { x: [0.4], y: [0] } },
                  { t: 18, s: [100] },
                ],
              },
              o: { a: 0, k: 0 },
              m: 1,
              nm: 'trim1',
            },
            {
              ty: 'sh',
              ks: {
                a: 0,
                k: {
                  i: [[0, 0], [0, 0]],
                  o: [[0, 0], [0, 0]],
                  v: [[18, -18], [-18, 18]],
                  c: false,
                },
              },
              nm: 'diag2',
            },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 100 },
              w: { a: 0, k: 9 },
              lc: 2,
              lj: 2,
              nm: 'stroke2',
            },
            {
              ty: 'tm',
              s: { a: 0, k: 0 },
              e: {
                a: 1,
                k: [
                  { t: 8, s: [0], i: { x: [0.6], y: [1] }, o: { x: [0.4], y: [0] } },
                  { t: 26, s: [100] },
                ],
              },
              o: { a: 0, k: 0 },
              m: 1,
              nm: 'trim2',
            },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, nm: 'tr' },
          ],
          nm: 'group',
        },
      ],
      ip: 0,
      op: 42,
      st: 0,
      bm: 0,
    },
  ],
};
