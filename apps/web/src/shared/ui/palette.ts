import type { Palette } from '@ew/shared/contracts';

/**
 * Report colours (spec docs/specs/settings-and-currency.md section 6): presets with a light and a
 * dark value per slot, overrides from the workspace, a report and a block, stable colours for
 * options and pinned values, and a contrast check for colours people choose.
 */

export interface Slots {
  readonly series: readonly string[];
  readonly sequential: readonly [string, string];
  readonly diverging: readonly [string, string, string];
  readonly good: string;
  readonly neutral: string;
  readonly bad: string;
}
export interface Modes {
  readonly light: Slots;
  readonly dark: Slots;
}
export type PresetId = Palette['preset'];

/** Card backgrounds the contrast check measures against. */
export const CARD = { light: '#ffffff', dark: '#1a2230' } as const;

// --- Colour arithmetic -------------------------------------------------------------------------

const clamp = (n: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, n));
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
function rgbToHex([r, g, b]: readonly [number, number, number]): string {
  return `#${[r, g, b]
    .map((x) =>
      Math.round(clamp(x) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
function rgbToHsl([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToRgb([h, s, l]: readonly [number, number, number]): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
const hsl = (h: number, s: number, l: number): string => rgbToHex(hslToRgb([((h % 360) + 360) % 360, clamp(s), clamp(l)]));

/** A colour between two others (t from 0 to 1). */
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Relative luminance (WCAG 2). */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** Graphics need 3:1 against their background (WCAG 1.4.11). */
export function weakContrast(hex: string): ('light' | 'dark')[] {
  return (['light', 'dark'] as const).filter((m) => contrast(hex, CARD[m]) < 3);
}
/** Black or white text, whichever reads better on a colour. */
export function inkOn(hex: string): string {
  return contrast(hex, '#000000') >= contrast(hex, '#ffffff') ? '#000000' : '#ffffff';
}
/** The colour itself where it stands out enough on `on`, else the nearest shade of it that does. */
export function readable(hex: string, on: string, ratio: number): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  const step = contrast(on, '#000000') >= contrast(on, '#ffffff') ? -0.01 : 0.01;
  let out = hex;
  for (let at = l; contrast(out, on) < ratio && (step < 0 ? at > 0 : at < 1);) {
    at = clamp(at + step);
    out = hsl(h, s, at);
  }
  return out;
}
export const isHex = (v: string): boolean => /^#[0-9a-fA-F]{6}$/.test(v);

// --- Presets ------------------------------------------------------------------------------------

const same = (s: Slots): Modes => ({ light: s, dark: s });

const EPOCHWEAVE: Modes = {
  light: {
    series: ['#1b252f', '#f59e0b', '#5b7ba6', '#2f9e8f', '#b4643c', '#9aa8bd', '#7c6f9b', '#8f9a4a'],
    sequential: ['#fdefc8', '#9a5b02'],
    diverging: ['#b4643c', '#eceef1', '#2f9e8f'],
    good: '#2f9e8f',
    neutral: '#8a94a3',
    bad: '#c2410c',
  },
  dark: {
    series: ['#e8ecf1', '#fbbf24', '#8fb0dd', '#5cc9b8', '#e09a6e', '#6b7a93', '#b4a7d6', '#c8cd8a'],
    sequential: ['#3a2e0f', '#fbbf24'],
    diverging: ['#e09a6e', '#243042', '#5cc9b8'],
    good: '#5cc9b8',
    neutral: '#8a94a3',
    bad: '#f08a5d',
  },
};
/** Okabe and Ito's eight colours, told apart with any common colour blindness. */
const COLOUR_BLIND_SAFE: Modes = {
  light: {
    series: ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#56b4e9', '#cc79a7', '#f0e442', '#000000'],
    sequential: ['#deebf7', '#08519c'],
    diverging: ['#d55e00', '#f2f2f2', '#0072b2'],
    good: '#009e73',
    neutral: '#999999',
    bad: '#d55e00',
  },
  dark: {
    series: ['#56b4e9', '#e69f00', '#009e73', '#d55e00', '#0072b2', '#cc79a7', '#f0e442', '#ffffff'],
    sequential: ['#0b2a45', '#56b4e9'],
    diverging: ['#d55e00', '#243042', '#56b4e9'],
    good: '#009e73',
    neutral: '#999999',
    bad: '#d55e00',
  },
};
const CALM: Modes = same({
  series: ['#5b7ba6', '#8aa59a', '#c9a66b', '#a37c82', '#7d8fa3', '#b8a98f', '#6f8f8a', '#9c8fb0'],
  sequential: ['#e3e9f1', '#3f5a80'],
  diverging: ['#a37c82', '#e9e7e3', '#6f8f8a'],
  good: '#6f8f8a',
  neutral: '#9aa3ad',
  bad: '#a37c82',
});
const HIGH_CONTRAST: Modes = {
  light: {
    series: ['#000000', '#d00000', '#0050d0', '#007a00', '#a05a00', '#7000a0', '#007a7a', '#505050'],
    sequential: ['#e6e6e6', '#000000'],
    diverging: ['#d00000', '#f2f2f2', '#0050d0'],
    good: '#007a00',
    neutral: '#505050',
    bad: '#d00000',
  },
  dark: {
    series: ['#ffffff', '#ff6b6b', '#6ba8ff', '#4cd964', '#ffb347', '#d08cff', '#40e0d0', '#c0c0c0'],
    sequential: ['#333333', '#ffffff'],
    diverging: ['#ff6b6b', '#333333', '#6ba8ff'],
    good: '#4cd964',
    neutral: '#c0c0c0',
    bad: '#ff6b6b',
  },
};
/** Shades of the accent: one family, from deep to light. */
function singleHue(accent: string): Modes {
  const [h, s] = rgbToHsl(hexToRgb(accent));
  const steps = (from: number, to: number): string[] =>
    Array.from({ length: 8 }, (_, i) => hsl(h, Math.max(0.35, s), from + ((to - from) * i) / 7));
  return {
    light: {
      series: steps(0.28, 0.78),
      sequential: [hsl(h, s, 0.94), hsl(h, s, 0.3)],
      diverging: [hsl(h + 180, s, 0.45), '#eceef1', hsl(h, s, 0.4)],
      good: hsl(h, s, 0.4),
      neutral: '#8a94a3',
      bad: hsl(h + 180, s, 0.45),
    },
    dark: {
      series: steps(0.82, 0.38),
      sequential: [hsl(h, s, 0.18), hsl(h, s, 0.7)],
      diverging: [hsl(h + 180, s, 0.6), '#243042', hsl(h, s, 0.65)],
      good: hsl(h, s, 0.65),
      neutral: '#8a94a3',
      bad: hsl(h + 180, s, 0.6),
    },
  };
}
/** The accent and its neighbours around the colour wheel. */
function brand(accent: string): Modes {
  const [h, s, l] = rgbToHsl(hexToRgb(accent));
  // Neighbours keep the accent's character without shouting: saturation is held to a calm range.
  const sat = Math.min(0.6, Math.max(0.35, s));
  const wheel = (light: number): string[] =>
    [0, 40, 160, 200, 300, 20, 110, 250].map((d, i) => (i === 0 ? accent : hsl(h + d, sat, light)));
  return {
    light: { ...EPOCHWEAVE.light, series: wheel(clamp(l, 0.35, 0.5)) },
    dark: { ...EPOCHWEAVE.dark, series: [hsl(h, sat, 0.68), ...wheel(0.66).slice(1)] },
  };
}

/** The default colours with the workspace's own in front, where ink stands without one. */
function ledBy(accent: string): Modes {
  const { light, dark } = EPOCHWEAVE;
  return {
    light: { ...light, series: [readable(accent, CARD.light, 3), ...light.series.slice(1)] },
    dark: { ...dark, series: [readable(accent, CARD.dark, 3), ...dark.series.slice(1)] },
  };
}

export const PRESETS: readonly { id: PresetId; label: string; description: string }[] = [
  { id: 'epochweave', label: 'EpochWeave', description: 'The default: ink or your accent, amber and calm blues' },
  { id: 'colourBlindSafe', label: 'Colour-blind safe', description: 'Okabe and Ito’s eight, told apart by everyone' },
  { id: 'calm', label: 'Calm', description: 'Muted tones for long reading' },
  { id: 'highContrast', label: 'High contrast', description: 'Strong colours for projectors and print' },
  { id: 'singleHue', label: 'Single hue', description: 'Shades of your accent colour' },
  { id: 'brand', label: 'Brand', description: 'Your accent and its neighbours' },
];

const DEFAULT_ACCENT = '#2563eb';

export function presetModes(id: PresetId, accent?: string): Modes {
  switch (id) {
    case 'colourBlindSafe':
      return COLOUR_BLIND_SAFE;
    case 'calm':
      return CALM;
    case 'highContrast':
      return HIGH_CONTRAST;
    case 'singleHue':
      return singleHue(accent ?? DEFAULT_ACCENT);
    case 'brand':
      return brand(accent ?? DEFAULT_ACCENT);
    default:
      return accent === undefined ? EPOCHWEAVE : ledBy(accent);
  }
}

/** A palette's colours in both modes: its preset, then the slots it sets itself. */
export function resolvePalette(p: Partial<Palette> | undefined, accent?: string, below?: Modes): Modes {
  const base = p?.preset !== undefined ? presetModes(p.preset, accent) : (below ?? presetModes('epochweave', accent));
  const apply = (s: Slots): Slots => ({
    series: p?.series && p.series.length > 0 ? [...p.series, ...s.series.slice(p.series.length)] : s.series,
    sequential: p?.sequential ?? s.sequential,
    diverging: p?.diverging ?? s.diverging,
    good: p?.good ?? s.good,
    neutral: p?.neutral ?? s.neutral,
    bad: p?.bad ?? s.bad,
  });
  return { light: apply(base.light), dark: apply(base.dark) };
}

/** Five heat steps along a sequential pair. */
export const heatSteps = ([lo, hi]: readonly [string, string]): string[] => [0, 0.25, 0.5, 0.75, 1].map((t) => mix(lo, hi, t));

/** CSS variables of a palette: series, heat steps, good, neutral, bad. */
export function paletteVars(s: Slots): Record<string, string> {
  const out: Record<string, string> = {};
  s.series.forEach((c, i) => (out[`--ew-chart${String(i + 1)}`] = c));
  heatSteps(s.sequential).forEach((c, i) => (out[`--ew-heat${String(i + 1)}`] = c));
  out['--ew-good'] = s.good;
  out['--ew-neutral'] = s.neutral;
  out['--ew-bad'] = s.bad;
  return out;
}

/** Colour names metadata uses on options, as chart colours (light, dark). */
const NAMED: Readonly<Record<string, readonly [string, string]>> = {
  gray: ['#94a3b8', '#64748b'],
  grey: ['#94a3b8', '#64748b'],
  neutral: ['#94a3b8', '#64748b'],
  blue: ['#3b82f6', '#60a5fa'],
  info: ['#3b82f6', '#60a5fa'],
  green: ['#16a34a', '#4ade80'],
  settled: ['#16a34a', '#4ade80'],
  amber: ['#f59e0b', '#fbbf24'],
  yellow: ['#eab308', '#facc15'],
  orange: ['#ea580c', '#fb923c'],
  attention: ['#f59e0b', '#fbbf24'],
  red: ['#dc2626', '#f87171'],
  refused: ['#dc2626', '#f87171'],
  purple: ['#8b5cf6', '#a78bfa'],
  teal: ['#0d9488', '#2dd4bf'],
  pink: ['#db2777', '#f472b6'],
};
export function namedColour(name: string | undefined, mode: 'light' | 'dark'): string | undefined {
  if (name === undefined) return undefined;
  if (isHex(name)) return name;
  const c = NAMED[name.toLowerCase()];
  return c ? c[mode === 'light' ? 0 : 1] : undefined;
}
