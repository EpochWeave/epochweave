import { describe, expect, it } from 'vitest';
import type { FlowProps } from '@ew/shared/contracts';
import { addMove, addStage, readStages, removeStage, saveStages, unreachable } from '../src/features/builder/domain/stages';
import { firstNumber, moreProps, numberProblem } from '../src/features/builder/field-more';
import { WorkspaceMeta, type ResolvedMetadata } from '../src/shared/metadata/metadata';

const JOB = 'custom.job';
const entry = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'define', id, type, props });
/** A workspace of what it defined itself. */
function workspace(...entries: ReturnType<typeof entry>[]): WorkspaceMeta {
  const base = [
    entry(`object:${JOB}`, 'object', { key: JOB, labelSingular: 'Job', labelPlural: 'Jobs' }),
    entry(`field:${JOB}.title`, 'field', { object: JOB, key: 'title', type: 'text', label: 'Title' }),
    entry(`field:${JOB}.cost`, 'field', { object: JOB, key: 'cost', type: 'integer', label: 'Cost' }),
  ];
  const all = [...new Map([...base, ...entries].map((e) => [e.id, e])).values()];
  return new WorkspaceMeta({
    version: 1,
    modules: [],
    tenantEntries: all,
    components: all.map((e) => ({ id: e.id, type: e.type, props: e.props, definedBy: 'tenant', propSources: {}, ownership: {} })),
  } as unknown as ResolvedMetadata);
}
/** What is saved, applied to the workspace it was saved in. */
const saved = (meta: WorkspaceMeta, stages: ReturnType<typeof readStages>): WorkspaceMeta => {
  const flow = meta.flows(JOB)[0];
  const ops = saveStages(meta, JOB, stages, { flow, field: flow && meta.field(JOB, flow.props.field) });
  const gone = new Set(ops.flatMap((o) => (o.op === 'removeEntry' ? [o.id] : [])));
  const kept = (meta.resolved.tenantEntries as ReturnType<typeof entry>[]).filter((e) => !gone.has(e.id));
  return workspace(...kept, ...ops.flatMap((o) => (o.op === 'upsertEntry' ? [o.entry as unknown as ReturnType<typeof entry>] : [])));
};

describe('stages made in the Builder', () => {
  it('start with three, and are saved with their field, colours and moves', () => {
    const meta = saved(workspace(), readStages(workspace(), undefined));
    const [flow] = meta.flows(JOB);
    expect(flow?.props).toMatchObject({
      field: 'stage',
      initial: 'new',
      states: { new: { on: { toInProgress: { target: 'inProgress', label: 'Start' } } }, done: { type: 'final', color: 'green' } },
    });
    expect(meta.field(JOB, 'stage')?.props).toMatchObject({
      type: 'status',
      options: [{ id: 'new' }, { id: 'inProgress' }, { id: 'done' }],
    });
  });

  it('keep who may and only when, and drop a condition that was taken off', () => {
    const first = saved(workspace(), readStages(workspace(), undefined));
    const check = { field: 'cost', is: 'more', value: '0', message: 'Say what it cost' } as const;
    const ruled = readStages(first, first.flows(JOB)[0]).map((s) =>
      s.key === 'inProgress' ? { ...s, lock: true, moves: s.moves.map((m) => ({ ...m, roles: ['admin'], checks: [check] })) } : s,
    );
    const second = saved(first, ruled);
    const id = `model:${JOB}.stage.inProgress.toDone`;
    expect((second.flows(JOB)[0]?.props as FlowProps).states['inProgress']).toMatchObject({
      lock: true,
      on: { toDone: { roles: ['admin'], guard: id } },
    });
    expect(readStages(second, second.flows(JOB)[0])).toEqual(ruled);
    const third = saved(
      second,
      readStages(second, second.flows(JOB)[0]).map((s) => ({ ...s, moves: s.moves.map((m) => ({ ...m, checks: [] })) })),
    );
    expect(third.component(id)).toBeUndefined();
  });

  it('put a new stage on the way, before the end, and say when nothing leads to one', () => {
    const start = readStages(workspace(), undefined);
    const more = addStage(start, 'Checking');
    expect(more.map((s) => s.key)).toEqual(['new', 'inProgress', 'checking', 'done']);
    expect(unreachable(more)).toEqual([]);
    const cut = more.map((s) => ({ ...s, moves: s.moves.filter((m) => m.target !== 'checking') }));
    expect(unreachable(cut)).toEqual(['Checking']);
    const gone = removeStage(more, 'done');
    expect(gone.flatMap((s) => s.moves.map((m) => m.target))).toEqual(['inProgress', 'checking']);
    const [first] = start;
    if (!first) throw new Error('no stage');
    expect(new Set(addMove(addMove(first, 'done'), 'done').moves.map((m) => m.event)).size).toBe(3);
  });
});

describe('numbers and settings of a field', () => {
  it('show the first number, and what is wrong with a pattern', () => {
    expect(firstNumber('INV-{YYYY}{MM}-{####}', new Date(2026, 2, 5))).toBe('INV-202603-0001');
    expect(numberProblem('INV-{####}')).toBeUndefined();
    expect(numberProblem('INV')).toBeDefined();
    expect(numberProblem('{##}-{##}')).toBeDefined();
  });

  it('take a setting off again, but turn a module’s yes into a no', () => {
    const was = { object: JOB, key: 'title', type: 'text', label: 'Title', unique: true } as const;
    expect(moreProps({}, was)).toMatchObject({ unique: false, parent: undefined, defaultValue: undefined });
    expect(moreProps({ defaultValue: '' }, undefined)).toMatchObject({ unique: undefined, defaultValue: undefined });
  });
});
