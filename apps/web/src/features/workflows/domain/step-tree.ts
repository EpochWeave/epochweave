import type { WorkflowStep } from '@ew/shared/contracts';

/** Steps inside steps: the paths of "Choose a path" and what "Repeat for each" does with every item. */

export type AnyStep = WorkflowStep & Record<string, unknown>;

export interface Path {
  readonly when: string;
  readonly label?: string | undefined;
  readonly steps: readonly WorkflowStep[];
}

/** A list of steps: the workflow's own, a path of a choice (its number, or what happens otherwise), or a repeat's. */
export type Block = 'workflow' | { readonly step: string; readonly path: number | 'otherwise' | 'items' };

export interface Place {
  readonly block: Block;
  readonly index: number;
}

export const pathsOf = (s: WorkflowStep): readonly Path[] => ((s as AnyStep)['branches'] as Path[] | undefined) ?? [];

/** The lists of steps inside a step, in the order people read them. */
export function blocksOf(s: WorkflowStep): { block: Exclude<Block, 'workflow'>; steps: readonly WorkflowStep[] }[] {
  const st = s as AnyStep;
  if (s.type === 'iterator') return [{ block: { step: s.id, path: 'items' }, steps: (st['steps'] as WorkflowStep[] | undefined) ?? [] }];
  if (s.type !== 'branch') return [];
  return [
    ...pathsOf(s).map((p, path) => ({ block: { step: s.id, path }, steps: p.steps })),
    { block: { step: s.id, path: 'otherwise' as const }, steps: (st['otherwise'] as WorkflowStep[] | undefined) ?? [] },
  ];
}

function withBlock(s: WorkflowStep, path: number | 'otherwise' | 'items', steps: WorkflowStep[]): WorkflowStep {
  if (path === 'items') return { ...s, steps };
  if (path === 'otherwise') {
    const { otherwise: _o, ...rest } = s as AnyStep;
    return steps.length > 0 ? { ...rest, otherwise: steps } : rest;
  }
  return { ...s, branches: pathsOf(s).map((p, n) => (n === path ? { ...p, steps } : p)) };
}

/** Every list of steps, changed from the inside out. */
function changeBlocks(steps: readonly WorkflowStep[], change: (steps: WorkflowStep[], block: Block) => WorkflowStep[]): WorkflowStep[] {
  const inside = (list: readonly WorkflowStep[], block: Block): WorkflowStep[] =>
    change(
      list.map((s) =>
        blocksOf(s).reduce<WorkflowStep>((out, b) => {
          const next = inside(b.steps, b.block);
          return next.length === b.steps.length && next.every((x, n) => x === b.steps[n]) ? out : withBlock(out, b.block.path, next);
        }, s),
      ),
      block,
    );
  return inside(steps, 'workflow');
}

export const sameBlock = (a: Block, b: Block): boolean =>
  typeof a === 'string' || typeof b === 'string' ? a === b : a.step === b.step && a.path === b.path;

export function insertStep(steps: readonly WorkflowStep[], at: Place, step: WorkflowStep): WorkflowStep[] {
  return changeBlocks(steps, (list, block) =>
    sameBlock(block, at.block) ? [...list.slice(0, at.index), step, ...list.slice(at.index)] : list,
  );
}

export function changeStep(steps: readonly WorkflowStep[], id: string, step: WorkflowStep): WorkflowStep[] {
  return changeBlocks(steps, (list) => (list.some((s) => s.id === id) ? list.map((s) => (s.id === id ? step : s)) : list));
}

export function removeStep(steps: readonly WorkflowStep[], id: string): WorkflowStep[] {
  return changeBlocks(steps, (list) => (list.some((s) => s.id === id) ? list.filter((s) => s.id !== id) : list));
}

/** Every step, those inside others after the one that holds them. */
export function allSteps(steps: readonly WorkflowStep[]): WorkflowStep[] {
  return steps.flatMap((s) => [s, ...blocksOf(s).flatMap((b) => allSteps(b.steps))]);
}

export const findStep = (steps: readonly WorkflowStep[], id: string): WorkflowStep | undefined => allSteps(steps).find((s) => s.id === id);

/** The steps that hold a step, outermost first; with it, the steps before it in each list. */
export function wayTo(
  steps: readonly WorkflowStep[],
  id: string,
): { holder?: WorkflowStep; before: readonly WorkflowStep[] }[] | undefined {
  const at = steps.findIndex((s) => s.id === id);
  if (at >= 0) return [{ before: steps.slice(0, at) }];
  for (const [n, s] of steps.entries())
    for (const b of blocksOf(s)) {
      const rest = wayTo(b.steps, id);
      if (rest) {
        const [first, ...more] = rest;
        return [{ before: steps.slice(0, n) }, { holder: s, before: first?.before ?? [] }, ...more];
      }
    }
  return undefined;
}

/** A step one place earlier or later in its own list. */
export function moveStep(steps: readonly WorkflowStep[], id: string, by: -1 | 1): WorkflowStep[] {
  return changeBlocks(steps, (list) => {
    const at = list.findIndex((s) => s.id === id);
    const [step, other] = [list[at], list[at + by]];
    return step && other ? list.map((s, i) => (i === at ? other : i === at + by ? step : s)) : list;
  });
}

/** Whether a step has another before and after it in its own list. */
export function neighbours(steps: readonly WorkflowStep[], id: string): { before: boolean; after: boolean } {
  const own =
    [steps, ...allSteps(steps).flatMap((s) => blocksOf(s).map((b) => b.steps))].find((list) => list.some((s) => s.id === id)) ?? [];
  const at = own.findIndex((s) => s.id === id);
  return { before: at > 0, after: at >= 0 && at < own.length - 1 };
}

const NAME_OR_TEXT = /"(?:[^"\\]|\\.)*"|(?<![\w.])[A-Za-z_]\w*/g;

/** A copy of a step right after it. Everything inside gets an id of its own, and formulas inside follow. */
export function duplicateStep(steps: readonly WorkflowStep[], id: string): { steps: WorkflowStep[]; copy: string } | undefined {
  const step = findStep(steps, id);
  if (!step) return undefined;
  const taken = new Set(allSteps(steps).map((s) => s.id));
  const ids = new Map(
    allSteps([step]).map((s) => {
      const base = s.id.replace(/\d+$/, '') || s.id;
      let next = `${base}2`;
      for (let n = 3; taken.has(next); n++) next = `${base}${String(n)}`;
      taken.add(next);
      return [s.id, next];
    }),
  );
  const formula = (f: string): string => f.replace(NAME_OR_TEXT, (w) => ids.get(w) ?? w);
  const copyOf = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string') return key === '$formula' || key === 'when' ? formula(v) : v;
    if (Array.isArray(v)) return v.map((x) => copyOf(x));
    if (v === null || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copyOf(x, k)]));
  };
  const renamed = (s: WorkflowStep): WorkflowStep =>
    blocksOf(s).reduce<WorkflowStep>((out, b) => withBlock(out, b.block.path, b.steps.map(renamed)), { ...s, id: ids.get(s.id) ?? s.id });
  const copied = copyOf(renamed(step)) as WorkflowStep;
  return {
    steps: changeBlocks(steps, (list) => list.flatMap((s) => (s.id === id ? [s, copied] : [s]))),
    copy: copied.id,
  };
}
