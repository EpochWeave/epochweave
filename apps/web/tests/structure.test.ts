/** The layout of the app holds (apps/web/README.md): what may import what, and no circles between features. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => f.split(sep).join('/'));

/** "features/records", "shared", "app" (main.tsx is part of it). */
const partOf = (path: string): string => {
  const [top = '', feature = ''] = path.split('/');
  return top === 'features' ? `features/${feature}` : top === 'shared' ? 'shared' : 'app';
};

const imports = files.flatMap((from) => {
  const text = readFileSync(join(SRC, from), 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}(?:\/[^']*)?)'/g)].map((m) => ({
    from,
    to: relative(SRC, normalize(join(SRC, dirname(from), m[1] ?? '')))
      .split(sep)
      .join('/'),
  }));
});
const crossing = imports.filter((i) => partOf(i.from) !== partOf(i.to));

describe('the structure of the web app', () => {
  it('finds the imports it checks', () => {
    expect(crossing.length).toBeGreaterThan(200);
  });

  it('keeps shared code free of features and of the app around them', () => {
    expect(crossing.filter((i) => partOf(i.from) === 'shared')).toEqual([]);
  });

  it('keeps features free of the app around them', () => {
    expect(crossing.filter((i) => i.from.startsWith('features/') && partOf(i.to) === 'app')).toEqual([]);
  });

  it('lets a feature use another only through its index', () => {
    const between = crossing.filter((i) => i.from.startsWith('features/') && i.to.startsWith('features/'));
    expect(between.filter((i) => i.to !== partOf(i.to))).toEqual([]);
  });

  it('has no circles between features', () => {
    const uses = new Map<string, Set<string>>();
    for (const { from, to } of crossing)
      if (from.startsWith('features/') && to.startsWith('features/'))
        uses.set(partOf(from), (uses.get(partOf(from)) ?? new Set()).add(partOf(to)));
    const circle = (at: string, path: readonly string[]): readonly string[] | undefined => {
      if (path.includes(at)) return [...path, at];
      for (const next of uses.get(at) ?? []) {
        const found = circle(next, [...path, at]);
        if (found) return found;
      }
      return undefined;
    };
    expect([...uses.keys()].map((f) => circle(f, [])).filter((c) => c !== undefined)).toEqual([]);
  });
});
