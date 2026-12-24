import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEMANTIC, cssVariables, palette } from '../src';

// Tests run from the repository root or from this library.
const cssPath = ['src/tokens.css', 'libs/ui/tokens/src/tokens.css'].map((p) => join(process.cwd(), p)).find((p) => existsSync(p)) ?? '';
const css = readFileSync(cssPath, 'utf8');

/** WCAG relative luminance contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe('tokens', () => {
  it('the CSS carries exactly the TypeScript values, in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const [name, value] of Object.entries(cssVariables(theme)))
        expect(css.toLowerCase()).toContain(`${name}: ${value};`.toLowerCase());
    }
  });

  it('points every shadcn theme name at its token', () => {
    const kebab = (t: string): string => t.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    for (const [name, token] of Object.entries(SEMANTIC)) expect(css).toContain(`--${name}: var(--ew-${kebab(token)});`);
  });

  it('text and controls meet WCAG AA contrast on their backgrounds', () => {
    for (const theme of ['light', 'dark'] as const) {
      const p = palette[theme];
      for (const bg of [p.ground, p.paper, p.surface, p.sunken]) {
        expect(contrast(p.ink, bg)).toBeGreaterThanOrEqual(7);
        expect(contrast(p.inkMuted, bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(p.threadInk, p.thread)).toBeGreaterThanOrEqual(4.5);
      for (const [fg, bg] of [
        [p.settled, p.settledSoft],
        [p.attention, p.attentionSoft],
        [p.refused, p.refusedSoft],
        [p.thread, p.threadSoft],
      ] as const)
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
