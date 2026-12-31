import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blueprintSchema, type Blueprint } from '@ew/composer/blueprint';
import { evalSetSchema, type EvalCase } from '../src/domain/cases';
import { markdownReport } from '../src/domain/report';
import { compare, namesConcept, scoreDesign, summarize, type CaseResult } from '../src/domain/score';

const lease: EvalCase = {
  id: 'rentals',
  industry: 'property',
  lang: 'en',
  description: 'We rent out flats and track leases and tenants.',
  expect: [{ names: ['lease', 'tenancy'], flow: true }, { names: ['tenant', 'renter'] }, { names: ['unit', 'flat'] }],
};

const bp = (objects: { name: string; plural: string; flow?: boolean }[]): Blueprint =>
  blueprintSchema.parse({
    summary: 'x',
    objects: objects.map((o) => ({
      name: o.name,
      plural: o.plural,
      fields: [{ name: 'Name', type: 'text' }],
      ...(o.flow === true
        ? {
            statusFlow: {
              name: 'Stages',
              start: 'Draft',
              states: [{ name: 'Draft' }, { name: 'Done', final: true }],
              moves: [{ name: 'Finish', from: 'Draft', to: 'Done' }],
            },
          }
        : {}),
    })),
  });

const result = (id: string, over: Partial<CaseResult> = {}): CaseResult => ({
  id,
  industry: 'x',
  lang: 'en',
  reached: 'build',
  questions: 2,
  problems: [],
  scenarios: { passed: 5, failed: 0, failedNames: [] },
  previewPassed: true,
  built: true,
  tokens: { input: 100, output: 50, calls: 2 },
  ms: 1000,
  design: scoreDesign(
    lease,
    bp([
      { name: 'Lease', plural: 'Leases', flow: true },
      { name: 'Tenant', plural: 'Tenants' },
      { name: 'Unit', plural: 'Units' },
    ]),
  ),
  ...over,
});

describe('the case set', () => {
  it('has 103 valid cases with unique ids, some not in English', () => {
    const path = fileURLToPath(new URL('../cases/business-descriptions.json', import.meta.url));
    const set = evalSetSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    expect(set.cases).toHaveLength(103);
    expect(set.cases.filter((c) => c.lang !== 'en').length).toBeGreaterThan(0);
    expect(set.cases.filter((c) => c.needs !== undefined)).toHaveLength(3);
    expect(set.cases.every((c) => c.expect.length >= 2)).toBe(true);
  });
});

describe('concepts', () => {
  it('match whole words, plurals and accents, never parts of words', () => {
    expect(namesConcept('Lease Leases', ['lease'])).toBe(true);
    expect(namesConcept('Job card Job cards', ['job card'])).toBe(true);
    expect(namesConcept('Branch Branches', ['branch'])).toBe(true);
    expect(namesConcept('Mkataba Mikataba', ['mikataba'])).toBe(true);
    expect(namesConcept('Matériel', ['materiel'])).toBe(true);
    expect(namesConcept('Release Releases', ['lease'])).toBe(false);
    expect(namesConcept('Customer', ['custom'])).toBe(false);
  });

  it('score what a design covers, which flows it has, and whether it is too big', () => {
    const s = scoreDesign(
      lease,
      bp([
        { name: 'Tenancy', plural: 'Tenancies' },
        { name: 'Renter', plural: 'Renters' },
      ]),
    );
    expect(s.concepts).toEqual({ expected: 3, found: 2, missing: ['unit'] });
    expect(s.flowsExpected).toEqual({ expected: 1, found: 0, missing: ['lease'] });
    expect(s.tooBig).toBe(false);
    const big = scoreDesign(
      { ...lease, maxObjects: 1 },
      bp([
        { name: 'Lease', plural: 'Leases', flow: true },
        { name: 'Unit', plural: 'Units' },
      ]),
    );
    expect(big.flowsExpected.found).toBe(1);
    expect(big.tooBig).toBe(true);
  });
});

describe('summary and comparison', () => {
  it('adds up rates, tokens and where cases stopped', () => {
    const s = summarize([
      result('a'),
      result('b', {
        built: false,
        previewPassed: false,
        reached: 'draft',
        error: { stage: 'preview', code: 'X', message: 'broke' },
        scenarios: { passed: 3, failed: 1, failedNames: ['n'] },
      }),
      result('c', {
        built: false,
        previewPassed: false,
        reached: undefined,
        error: { stage: 'interview', code: 'X', message: 'no' },
        ms: 3000,
      }),
    ]);
    expect(s.buildRate).toBe(0.3333);
    expect(s.failedAt).toEqual({ interview: 1, draft: 0, preview: 1, build: 0 });
    expect(s.scenarioPassRate).toBe(0.9286);
    expect(s.conceptCoverage).toBe(1);
    expect(s.tokens).toEqual({ input: 300, output: 150, calls: 6 });
    expect(s.medianMs).toBe(1000);
  });

  it('flags falls beyond the tolerance and names cases that stopped building', () => {
    const base = ['a', 'b', 'c', 'd', 'e'].map((id) => result(id));
    const now = [...base.slice(0, 4), result('e', { built: false }), result('new')];
    const c = compare(base, now);
    expect(c.regressions).toEqual(['buildRate fell from 100.0% to 80.0%']);
    expect(c.newlyFailing).toEqual(['e']);
    expect(compare(base, base).regressions).toEqual([]);
  });

  it('writes a report that names what was not built and what was missing', () => {
    const rs = [
      result('a'),
      result('b', { built: false, error: { stage: 'draft', code: 'UPSTREAM_FAILED', message: 'Bad | shape' } }),
      result('c', {
        built: false,
        previewPassed: false,
        scenarios: {
          passed: 4,
          failed: 1,
          failedNames: ['A lease can be created with its required fields'],
          failures: [
            { name: 'A lease can be created with its required fields', origin: 'generated', step: 0, message: 'Unit is required' },
          ],
        },
      }),
    ];
    const md = markdownReport(
      { startedAt: '2026-12-23T00:00:00Z', promptVersion: 'p1', model: 'anthropic/m', caseSet: 'x.json' },
      summarize(rs),
      rs,
      [{ what: 'The assistant answers', ok: false, got: 'Nothing | at all' }],
      compare(rs, rs),
    );
    expect(md).toContain('| Built (passed every check and test) | 33.3% |');
    expect(md).toContain('| c | A lease can be created with its required fields | our generator | 1 | Unit is required |');
    expect(md).toContain('| b | draft | Bad \\| shape |');
    expect(md).toContain('| The assistant answers | NO | Nothing \\| at all |');
    expect(md).toContain('No regressions.');
  });
});
