/**
 * EpochWeave design tokens, from the brand of epochweave.com: slate ink for the controls, a
 * night-blue rail, the amber of the mark for what waits and for EpochWeave itself, and muted signal
 * colours for outcomes. One source: CSS variables (tokens.css) and Tailwind's theme come from it.
 */
export const palette = {
  // ground: the app frame. paper: where the work is. surface: cards and overlays. night: the rail.
  // primary: every control people press or have chosen. A workspace's own colour takes its place, with
  // primaryLine, thread (links, focus) and nightAccent worked out from it so that they can be read.
  // attention: what waits for something. brand: the amber of the EpochWeave mark, for EpochWeave itself.
  light: {
    ground: '#F1F3F5',
    paper: '#FFFFFF',
    surface: '#FFFFFF',
    sunken: '#F6F7F9',
    ink: '#1B252F',
    inkMuted: '#5B6573',
    inkFaint: '#66707D',
    rule: '#E3E6EA',
    ruleStrong: '#CDD2D9',
    primary: '#1B252F',
    primaryInk: '#FFFFFF',
    primaryLine: '#1B252F',
    thread: '#A16207',
    threadInk: '#FFFFFF',
    threadSoft: '#FEF6E0',
    settled: '#166534',
    settledSoft: '#E6F4EC',
    attention: '#7A5306',
    attentionSoft: '#FEF6E0',
    refused: '#B91C1C',
    refusedSoft: '#FDECEC',
    brand: '#FBBF24',
    brandInk: '#151D2A',
    brandSoft: '#FEF0C3',
    night: '#151D2A',
    nightRaised: '#2A3445',
    nightInk: '#E6E9EE',
    nightMuted: '#8A96A8',
    nightAccent: '#FBBF24',
    nightAccentInk: '#151D2A',
    info: '#1D4ED8',
    infoSoft: '#E8EFFD',
    neutralInk: '#444D5A',
    neutralSoft: '#F1F3F5',
    dotSettled: '#16A34A',
    dotAttention: '#F59E0B',
    dotRefused: '#DC2626',
    dotInfo: '#2563EB',
    dotNeutral: '#8A96A8',
    tintBlue: '#DBE4F3',
    tintBlueInk: '#2A4A85',
    tintClay: '#F3E3D6',
    tintClayInk: '#8A4A1C',
    tintGreen: '#E2EFE0',
    tintGreenInk: '#355E2C',
    tintPurple: '#E6E0F3',
    tintPurpleInk: '#4B3A85',
    tintAmber: '#FEF0C3',
    tintAmberInk: '#7A5306',
    rowOpen: '#FFFBEF',
    headBand: '#FAFBFC',
    hairline: '#ECEEF1',
    chart1: '#1B252F',
    chart2: '#F59E0B',
    chart3: '#5B7BA6',
    chart4: '#2F9E8F',
    chart5: '#C9D3E3',
    chart6: '#B4643C',
    heat1: '#FDEFC8',
    heat2: '#FBD982',
    heat3: '#F5B83D',
    heat4: '#D98A07',
    heat5: '#9A5B02',
  },
  dark: {
    ground: '#0F141C',
    paper: '#161D29',
    surface: '#1B2330',
    sunken: '#202A38',
    ink: '#E8ECF1',
    inkMuted: '#A3ADBA',
    inkFaint: '#7D8896',
    rule: '#283243',
    ruleStrong: '#344055',
    primary: '#E8ECF1',
    primaryInk: '#161D29',
    primaryLine: '#E8ECF1',
    thread: '#FBBF24',
    threadInk: '#151D2A',
    threadSoft: '#3A2E0F',
    settled: '#4ADE80',
    settledSoft: '#12301F',
    attention: '#F59E0B',
    attentionSoft: '#33260C',
    refused: '#F87171',
    refusedSoft: '#3A1717',
    brand: '#FBBF24',
    brandInk: '#151D2A',
    brandSoft: '#3A2E0F',
    night: '#0B1017',
    nightRaised: '#1F2937',
    nightInk: '#E6E9EE',
    nightMuted: '#8A96A8',
    nightAccent: '#FBBF24',
    nightAccentInk: '#151D2A',
    info: '#93B4F8',
    infoSoft: '#172440',
    neutralInk: '#C4CAD3',
    neutralSoft: '#253041',
    dotSettled: '#4ADE80',
    dotAttention: '#FBBF24',
    dotRefused: '#F87171',
    dotInfo: '#60A5FA',
    dotNeutral: '#8A96A8',
    tintBlue: '#1E2C45',
    tintBlueInk: '#A9C0EC',
    tintClay: '#3A2618',
    tintClayInk: '#E9B48C',
    tintGreen: '#1C3020',
    tintGreenInk: '#A7D49B',
    tintPurple: '#2B2340',
    tintPurpleInk: '#C4B5F0',
    tintAmber: '#3A2E0F',
    tintAmberInk: '#FBD27A',
    rowOpen: '#2A2410',
    headBand: '#1A2230',
    hairline: '#243042',
    chart1: '#E8ECF1',
    chart2: '#FBBF24',
    chart3: '#8FB0DD',
    chart4: '#5CC9B8',
    chart5: '#4A5870',
    chart6: '#E09A6E',
    heat1: '#3A2E0F',
    heat2: '#5C4510',
    heat3: '#8A6410',
    heat4: '#C48A12',
    heat5: '#FBBF24',
  },
} as const;

export type ColorToken = keyof (typeof palette)['light'];

/**
 * Type: each platform's own interface face (SF Pro, Segoe UI Variable, Roboto), tabular figures
 * for numbers. 14 px body. No web font: the licence allowlist holds no font licence.
 */
export const type = {
  family: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace',
  size: { xs: '13px', sm: '14px', base: '14px', md: '15px', lg: '20px', xl: '22px', xxl: '24px' },
  leading: { tight: '1.2', snug: '1.35', normal: '1.5' },
  weight: { regular: '400', medium: '500', strong: '600' },
} as const;

/** Spacing in a 4 px grid; rows of ledger tables are 36 px. */
export const space = {
  0: '0',
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  5: '20px',
  6: '24px',
  8: '32px',
  10: '40px',
  12: '48px',
  16: '64px',
} as const;

/** Rounded controls (8 px), softer cards (12 px); tables stay square. */
export const radius = { control: '9px', overlay: '10px', sheet: '16px', none: '0' } as const;

/** Cards lift a hair; only overlays float. */
export const shadow = {
  sheet: '0 1px 2px rgb(21 29 42 / 0.06)',
  overlay: '0 16px 40px -8px rgb(21 29 42 / 0.22), 0 2px 6px -2px rgb(21 29 42 / 0.08)',
} as const;

/** Motion answers actions only: opening, closing, a status moving. */
export const motion = { quick: '120ms', move: '220ms', ease: 'cubic-bezier(0.2, 0.7, 0.2, 1)' } as const;

const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The CSS custom properties of one theme. */
export function cssVariables(theme: 'light' | 'dark'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(palette[theme])) out[`--ew-${kebab(k)}`] = v;
  return out;
}

/**
 * The theme names of shadcn/ui components, and the token each one uses. Components keep their
 * class names (bg-primary, text-muted-foreground, ...); this mapping gives them our look.
 */
export const SEMANTIC = {
  background: 'paper',
  foreground: 'ink',
  card: 'surface',
  'card-foreground': 'ink',
  popover: 'surface',
  'popover-foreground': 'ink',
  primary: 'primary',
  'primary-foreground': 'primaryInk',
  secondary: 'sunken',
  'secondary-foreground': 'ink',
  muted: 'sunken',
  'muted-foreground': 'inkMuted',
  accent: 'sunken',
  'accent-foreground': 'ink',
  destructive: 'refused',
  border: 'rule',
  input: 'ruleStrong',
  ring: 'thread',
} as const satisfies Record<string, ColorToken>;
