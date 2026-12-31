import type { Blueprint } from '@ew/composer/blueprint';
import { DEFAULT_MAX_OBJECTS, WORK, type EvalCase } from './cases';

/** How far a case got. Each stage needs the one before it. */
export const STAGES = ['interview', 'draft', 'preview', 'build'] as const;
export type Stage = (typeof STAGES)[number];

export interface CaseResult {
  readonly id: string;
  readonly industry: string;
  readonly lang: string;
  /** The last stage that succeeded; undefined when the interview already failed. */
  readonly reached: Stage | undefined;
  readonly error?: { readonly stage: Stage; readonly code: string; readonly message: string };
  readonly questions: number;
  /** What it asked, and the answers it suggested. */
  readonly asked?: readonly { readonly question: string; readonly answer: string }[];
  readonly design?: DesignScore;
  /** The blueprint the model wrote, for reviewing why a case went as it did. */
  readonly blueprint?: unknown;
  /** Problems found by compiling the blueprint or by the change pipeline. */
  readonly problems: readonly string[];
  /** What the design promises and does not show. Older results do not say. */
  readonly remarks?: readonly string[];
  readonly scenarios: {
    readonly passed: number;
    readonly failed: number;
    readonly failedNames: readonly string[];
    /** The first failing step of each failed scenario: whose test it was, and what went wrong. */
    readonly failures?: readonly ScenarioFailure[];
  };
  readonly previewPassed: boolean;
  readonly built: boolean;
  readonly tokens: { readonly input: number; readonly output: number; readonly calls: number };
  readonly ms: number;
}

export interface ScenarioFailure {
  readonly name: string;
  /** "generated": a test our code writes from the design; "blueprint": one the model wrote. */
  readonly origin: 'blueprint' | 'generated';
  readonly step: number;
  readonly message: string;
}

export interface DesignScore {
  readonly objects: number;
  readonly fields: number;
  readonly flows: number;
  readonly blueprintScenarios: number;
  readonly concepts: { readonly expected: number; readonly found: number; readonly missing: readonly string[] };
  readonly flowsExpected: { readonly expected: number; readonly found: number; readonly missing: readonly string[] };
  /** What the case asks for besides records and is not there. Older results do not say. */
  readonly missingWork?: readonly string[];
  readonly tooBig: boolean;
}

/** Lower case without accents, so "Matériel" and "materiel" compare equal. */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whether a name uses one of the words, as a whole word (plural endings allowed). */
export function namesConcept(name: string, words: readonly string[]): boolean {
  const n = fold(name);
  return words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(fold(w))}(s|es)?($|[^\\p{L}\\p{N}])`, 'u').test(n));
}

export function scoreDesign(c: EvalCase, bp: Blueprint): DesignScore {
  const concepts = { expected: 0, found: 0, missing: [] as string[] };
  const flows = { expected: 0, found: 0, missing: [] as string[] };
  for (const e of c.expect) {
    const label = e.names[0] ?? '';
    const objects = bp.objects.filter((o) => namesConcept(`${o.name} ${o.plural}`, e.names));
    concepts.expected += 1;
    if (objects.length > 0) concepts.found += 1;
    else concepts.missing.push(label);
    if (e.flow === true) {
      flows.expected += 1;
      if (objects.some((o) => o.statusFlow !== undefined)) flows.found += 1;
      else flows.missing.push(label);
    }
  }
  const work: Record<(typeof WORK)[number], number> = {
    calculation: bp.objects.flatMap((o) => o.fields).filter((f) => f.calculated !== undefined).length,
    document: bp.documents?.length ?? 0,
    report: bp.reports?.length ?? 0,
    workflow: bp.workflows?.length ?? 0,
    limit: bp.objects.filter((o) => o.limited !== undefined).length,
    numbering: bp.objects.flatMap((o) => o.fields).filter((f) => f.numbered !== undefined).length,
    lock: bp.objects.flatMap((o) => o.statusFlow?.states ?? []).filter((s) => s.locked === true).length,
    role: bp.objects.flatMap((o) => o.statusFlow?.moves ?? []).filter((m) => m.roles !== undefined).length,
  };
  return {
    objects: bp.objects.length,
    fields: bp.objects.reduce((n, o) => n + o.fields.length, 0),
    flows: bp.objects.filter((o) => o.statusFlow !== undefined).length,
    blueprintScenarios: bp.scenarios.length,
    concepts,
    flowsExpected: flows,
    missingWork: (c.needs ?? []).filter((kind) => work[kind] === 0),
    tooBig: bp.objects.length > (c.maxObjects ?? DEFAULT_MAX_OBJECTS),
  };
}

export interface Summary {
  readonly cases: number;
  /** Share of cases whose design passed every check and test, and was built. */
  readonly buildRate: number;
  readonly previewPassRate: number;
  /** Expected concepts found, over all cases that produced a design. */
  readonly conceptCoverage: number;
  readonly flowCoverage: number;
  /** Scenario tests that passed, over all that ran. */
  readonly scenarioPassRate: number;
  readonly tooBig: number;
  readonly meanObjects: number;
  readonly failedAt: Readonly<Record<Stage, number>>;
  readonly tokens: { readonly input: number; readonly output: number; readonly calls: number };
  readonly medianMs: number;
}

function ratio(n: number, d: number): number {
  return d === 0 ? 0 : Math.round((n / d) * 10_000) / 10_000;
}

export function summarize(results: readonly CaseResult[]): Summary {
  const designs = results.flatMap((r) => (r.design ? [r.design] : []));
  const sum = (f: (d: DesignScore) => number): number => designs.reduce((n, d) => n + f(d), 0);
  const scenarios = results.reduce((n, r) => ({ p: n.p + r.scenarios.passed, f: n.f + r.scenarios.failed }), { p: 0, f: 0 });
  const failedAt = Object.fromEntries(STAGES.map((s) => [s, results.filter((r) => r.error?.stage === s).length])) as Record<Stage, number>;
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  return {
    cases: results.length,
    buildRate: ratio(results.filter((r) => r.built).length, results.length),
    previewPassRate: ratio(results.filter((r) => r.previewPassed).length, results.length),
    conceptCoverage: ratio(
      sum((d) => d.concepts.found),
      sum((d) => d.concepts.expected),
    ),
    flowCoverage: ratio(
      sum((d) => d.flowsExpected.found),
      sum((d) => d.flowsExpected.expected),
    ),
    scenarioPassRate: ratio(scenarios.p, scenarios.p + scenarios.f),
    tooBig: designs.filter((d) => d.tooBig).length,
    meanObjects: designs.length === 0 ? 0 : Math.round((sum((d) => d.objects) / designs.length) * 100) / 100,
    failedAt,
    tokens: results.reduce(
      (t, r) => ({ input: t.input + r.tokens.input, output: t.output + r.tokens.output, calls: t.calls + r.tokens.calls }),
      { input: 0, output: 0, calls: 0 },
    ),
    medianMs: ms.length === 0 ? 0 : (ms[Math.floor((ms.length - 1) / 2)] ?? 0),
  };
}

/** How much a rate may fall before a run counts as worse than the baseline. */
export const TOLERANCE = { buildRate: 0.05, conceptCoverage: 0.03, flowCoverage: 0.05, scenarioPassRate: 0.05 } as const;

export interface Comparison {
  readonly regressions: readonly string[];
  readonly improvements: readonly string[];
  /** Cases built in the baseline that were not built now. */
  readonly newlyFailing: readonly string[];
  readonly newlyBuilt: readonly string[];
}

/** Compare a run with a baseline run of the same cases. Only cases in both are compared. */
export function compare(baseline: readonly CaseResult[], current: readonly CaseResult[]): Comparison {
  const ids = new Set(current.map((r) => r.id));
  const before = baseline.filter((r) => ids.has(r.id));
  const now = current.filter((r) => before.some((b) => b.id === r.id));
  const a = summarize(before);
  const b = summarize(now);
  const regressions: string[] = [];
  const improvements: string[] = [];
  for (const key of Object.keys(TOLERANCE) as (keyof typeof TOLERANCE)[]) {
    const delta = Math.round((b[key] - a[key]) * 10_000) / 10_000;
    const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
    if (delta < -TOLERANCE[key]) regressions.push(`${key} fell from ${pct(a[key])} to ${pct(b[key])}`);
    else if (delta > TOLERANCE[key]) improvements.push(`${key} rose from ${pct(a[key])} to ${pct(b[key])}`);
  }
  const built = (rs: readonly CaseResult[]): Set<string> => new Set(rs.filter((r) => r.built).map((r) => r.id));
  const wasBuilt = built(before);
  const isBuilt = built(now);
  return {
    regressions,
    improvements,
    newlyFailing: [...wasBuilt].filter((id) => !isBuilt.has(id)).sort(),
    newlyBuilt: [...isBuilt].filter((id) => !wasBuilt.has(id)).sort(),
  };
}
