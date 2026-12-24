/**
 * EpochWeave design tokens. Quiet neutral surfaces so the records are what you see; ink for the
 * primary action; one cobalt accent for focus, selection, links and status flows; muted signal
 * colours for outcomes. One source: CSS variables (tokens.css) and Tailwind's theme come from it.
 */
export const palette = {
  // ground: the sidebar and app frame. paper: where the work is. surface: cards and overlays.
  light: {
    ground: '#F7F7F8',
    paper: '#FFFFFF',
    surface: '#FFFFFF',
    sunken: '#F4F4F6',
    ink: '#17181C',
    inkMuted: '#5C606C',
    inkFaint: '#8E919B',
    rule: '#E9E9EC',
    ruleStrong: '#DCDDE2',
    primary: '#17181C',
    primaryInk: '#FFFFFF',
    thread: '#2F5BDB',
    threadInk: '#FFFFFF',
    threadSoft: '#EEF2FD',
    settled: '#1B7447',
    settledSoft: '#E7F5EE',
    attention: '#94590A',
    attentionSoft: '#FDF3E1',
    refused: '#C2302A',
    refusedSoft: '#FDECEA',
  },
  dark: {
    ground: '#111113',
    paper: '#151518',
    surface: '#1B1B1F',
    sunken: '#1F1F23',
    ink: '#EDEDF0',
    inkMuted: '#A2A4AD',
    inkFaint: '#6E717B',
    rule: '#27282D',
    ruleStrong: '#34353B',
    primary: '#EDEDF0',
    primaryInk: '#151518',
    thread: '#86A2F6',
    threadInk: '#111113',
    threadSoft: '#1E2541',
    settled: '#5BC48D',
    settledSoft: '#13291D',
    attention: '#E3A94C',
    attentionSoft: '#2E2310',
    refused: '#F2837A',
    refusedSoft: '#341816',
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
  size: { xs: '12px', sm: '13px', base: '14px', md: '15px', lg: '18px', xl: '22px', xxl: '28px' },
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
export const radius = { control: '8px', overlay: '10px', sheet: '12px', none: '0' } as const;

/** Cards lift a hair; only overlays float. */
export const shadow = {
  sheet: '0 1px 2px rgb(16 17 20 / 0.04), 0 0 0 1px rgb(16 17 20 / 0.05)',
  overlay: '0 12px 32px -8px rgb(16 17 20 / 0.18), 0 2px 6px -2px rgb(16 17 20 / 0.08)',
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
