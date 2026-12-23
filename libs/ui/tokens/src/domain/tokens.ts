/**
 * EpochWeave design tokens: "ledger and loom". Records are kept like a ledger (ruled lines, ink,
 * tabular figures); the one accent is an indigo thread, used for status flows, focus and the
 * primary action. One source: CSS variables (tokens.css) and Tailwind's theme are written from it.
 */
export const palette = {
  light: {
    paper: '#F6F8F7',
    surface: '#FFFFFF',
    sunken: '#EEF2F0',
    ink: '#22302C',
    inkMuted: '#5B6B66',
    inkFaint: '#8A9893',
    rule: '#D3DCD7',
    ruleStrong: '#B7C4BE',
    thread: '#2F4B9A',
    threadInk: '#FFFFFF',
    threadSoft: '#E6EBF7',
    settled: '#276B43',
    settledSoft: '#E3F1E8',
    attention: '#865710',
    attentionSoft: '#FBF0DC',
    refused: '#B4232C',
    refusedSoft: '#FBE5E6',
  },
  dark: {
    paper: '#11161F',
    surface: '#171E29',
    sunken: '#0D1219',
    ink: '#E4E9EF',
    inkMuted: '#A3AEBB',
    inkFaint: '#6E7A88',
    rule: '#2A3341',
    ruleStrong: '#3A4555',
    thread: '#8FA6E8',
    threadInk: '#0D1219',
    threadSoft: '#1E2A47',
    settled: '#6CC392',
    settledSoft: '#14301F',
    attention: '#E2B260',
    attentionSoft: '#33260F',
    refused: '#F07A80',
    refusedSoft: '#3A171A',
  },
} as const;

export type ColorToken = keyof (typeof palette)['light'];

/** Type: the system UI face, tabular figures for numbers. Scale from 13 px body (dense work). */
export const type = {
  family: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace',
  size: { xs: '11.5px', sm: '12.5px', base: '13.5px', md: '15px', lg: '18px', xl: '23px', xxl: '30px' },
  leading: { tight: '1.2', snug: '1.35', normal: '1.5' },
  weight: { regular: '400', medium: '520', strong: '640' },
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

/** One small radius for controls; panels and tables are square, like a ledger page. */
export const radius = { control: '4px', overlay: '6px', none: '0' } as const;

/** Only overlays float. */
export const shadow = { overlay: '0 8px 28px -6px rgb(17 24 39 / 0.22), 0 2px 6px -2px rgb(17 24 39 / 0.12)' } as const;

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
  primary: 'thread',
  'primary-foreground': 'threadInk',
  secondary: 'sunken',
  'secondary-foreground': 'ink',
  muted: 'sunken',
  'muted-foreground': 'inkMuted',
  accent: 'threadSoft',
  'accent-foreground': 'ink',
  destructive: 'refused',
  border: 'rule',
  input: 'ruleStrong',
  ring: 'thread',
} as const satisfies Record<string, ColorToken>;
