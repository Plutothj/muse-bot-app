/**
 * Color helpers for the Muse orb.
 *
 * The orb must look 3D using SHADES OF ONE BRAND COLOR only — a lighter tint
 * where the light hits, a darker shade underneath. Never blend unrelated hues
 * (that reads as a cheap AI gradient).
 */

function clamp(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseHex(hex: string): { r: number; g: number; b: number } {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => char + char)
          .join('')
      : normalized;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => clamp(value).toString(16).padStart(2, '0')).join('')}`;
}

/** Mix toward white. amount 0 = base, 1 = pure white. */
export function tint(hex: string, amount: number): string {
  const { r, g, b } = parseHex(hex);
  return toHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
}

/** Mix toward black. amount 0 = base, 1 = pure black. */
export function shade(hex: string, amount: number): string {
  const { r, g, b } = parseHex(hex);
  return toHex(r * (1 - amount), g * (1 - amount), b * (1 - amount));
}

export type OrbShades = {
  /** Brightest point where light hits. */
  highlight: string;
  /** Lit top-left face. */
  light: string;
  /** Base brand color. */
  base: string;
  /** Shadowed underside. */
  dark: string;
  /** Deepest crease / contact edge. */
  deepest: string;
};

/** Derives a monochrome 3D shading ramp from one brand color. */
export function orbShades(base: string): OrbShades {
  return {
    highlight: tint(base, 0.55),
    light: tint(base, 0.22),
    base,
    dark: shade(base, 0.42),
    deepest: shade(base, 0.68),
  };
}
