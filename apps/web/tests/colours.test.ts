/** A workspace's colour is on every control, and can be read there whatever colour it is. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, presetModes } from '../src/shared/ui/palette';
import { accentVars } from '../src/shared/workspace/appearance';

const PAPER = { light: '#ffffff', dark: '#161d29' } as const;
const ACCENTS = ['#0f6e84', '#fde047', '#ffffff', '#000000', '#1e1b4b', '#dc2626', '#86efac'];

describe.each(['light', 'dark'] as const)('the workspace colour in %s', (mode) => {
  it.each(ACCENTS)('%s can be read on every control', (accent) => {
    const v = (name: string): string => accentVars(accent, mode)[`--ew-${name}`] ?? '';
    expect(contrast(v('primary-ink'), v('primary'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v('primary-line'), PAPER[mode])).toBeGreaterThanOrEqual(3);
    expect(contrast(v('thread'), PAPER[mode])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v('thread'), v('thread-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v('thread-ink'), v('thread'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v('night-accent'), '#2a3445')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v('night-accent-ink'), v('night-accent'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(presetModes('epochweave', accent)[mode].series[0] ?? '', PAPER[mode])).toBeGreaterThanOrEqual(2.9);
  });

  it('leaves a colour that already reads well as it was chosen', () => {
    if (mode === 'light') expect(accentVars('#0f6e84', mode)).toMatchObject({ '--ew-primary': '#0f6e84', '--ew-primary-line': '#0f6e84' });
  });
});

it('no screen gives a control a colour of its own', () => {
  const src = join(import.meta.dirname, '../src');
  const own = /\b(?:bg|text|border|ring|outline|fill|stroke|accent|after:bg)-brand\b|\bbg-ink text-paper\b/;
  // The ticks of the stages behind a record are marks, not controls.
  const marks = join('features', 'records', 'page', 'stage.tsx');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && f !== marks);
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((f) => own.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
});
