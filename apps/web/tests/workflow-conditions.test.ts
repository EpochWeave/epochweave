import type { FieldProps, WorkflowStep } from '@ew/shared/contracts';
import { describe, expect, it } from 'vitest';
import { conditionFormula, missingIn, readCondition, type Condition } from '../src/features/workflows/domain/conditions';
import { cronOf, planOf, scheduleText } from '../src/features/workflows/domain/schedule';
import {
  allSteps,
  changeStep,
  duplicateStep,
  insertStep,
  moveStep,
  neighbours,
  removeStep,
  wayTo,
} from '../src/features/workflows/domain/step-tree';
import type { Variable } from '../src/features/workflows/domain/variables';

const v = (path: string, type: FieldProps['type'], object?: string): Variable => ({
  path,
  label: path,
  group: 'Trigger',
  field: { object: 'custom.job', key: 'x', type, label: path },
  ...(object !== undefined ? { object } : {}),
});
const DATA = [
  v('today', 'date'),
  v('record.title', 'text'),
  v('record.total', 'money'),
  v('record.deposit', 'money'),
  v('record.due', 'date'),
  v('record.vip', 'boolean'),
  v('record.customer', 'relation', 'custom.customer'),
  v('record.customer.name', 'text'),
  v('COUNT(found)', 'integer'),
];

describe('conditions as sentences', () => {
  const both = (c: Condition, formula: string): void => {
    expect(conditionFormula(c, DATA)).toBe(formula);
    expect(readCondition(formula, DATA)).toEqual(c);
  };

  it('are written as formulas and read back the same', () => {
    both(
      { join: 'all', clauses: [{ data: 'record.total', is: 'more', value: '1000' }] },
      'NOT ISBLANK(record.total) AND AMOUNT(record.total) > 1000',
    );
    both({ join: 'all', clauses: [{ data: 'record.customer.name', is: 'filled' }] }, 'NOT ISBLANK(record.customer.name)');
    both({ join: 'all', clauses: [{ data: 'record.due', is: 'less', other: 'today' }] }, 'NOT ISBLANK(record.due) AND record.due < today');
    both(
      {
        join: 'any',
        clauses: [
          { data: 'record.title', is: 'is', value: 'a) OR ("b" \\ c' },
          { data: 'record.vip', is: 'is', value: 'false' },
          { data: 'COUNT(found)', is: 'atLeast', value: '2' },
        ],
      },
      '(NOT ISBLANK(record.title) AND record.title = "a) OR (\\"b\\" \\\\ c") OR (ISBLANK(record.vip) OR record.vip = FALSE) OR (NOT ISBLANK(COUNT(found)) AND COUNT(found) >= 2)',
    );
    both(
      {
        join: 'all',
        clauses: [
          { data: 'record.total', is: 'isNot', other: 'record.deposit' },
          { data: 'record.due', is: 'is', value: '2026-01-05' },
        ],
      },
      '(ISBLANK(record.total) OR AMOUNT(record.total) <> AMOUNT(record.deposit)) AND (NOT ISBLANK(record.due) AND record.due = DATE(2026, 1, 5))',
    );
  });

  it('are kept while unfinished, in words the checks refuse', () => {
    const half = conditionFormula({ join: 'all', clauses: [{ data: 'record.total', is: 'more', value: '' }] }, DATA);
    expect(half).toBe('NOT ISBLANK(record.total) AND AMOUNT(record.total) > ?');
    expect(readCondition(half, DATA)).toEqual({ join: 'all', clauses: [{ data: 'record.total', is: 'more' }] });
    expect(missingIn(half, DATA)).toBe('Say what it is compared with');
    expect(missingIn('', DATA)).toBe('Say when');
    expect(missingIn('AMOUNT(record.total) * 2 > 5', DATA)).toBeUndefined();
  });

  it('leave a formula that says more as it is', () => {
    for (const f of [
      'record.total',
      'AMOUNT(record.total) * 2 > 5',
      '(ISBLANK(record.due)) AND (record.vip) OR (record.vip)',
      'ISBLANK(record.gone)',
      'TRUE',
    ])
      expect(readCondition(f, DATA)).toBeUndefined();
  });
});

const wait = (id: string): WorkflowStep => ({ id, type: 'delay', for: 'PT1H' });
const TREE: WorkflowStep[] = [
  wait('first'),
  {
    id: 'choose',
    type: 'branch',
    branches: [
      { when: 'TRUE', steps: [wait('a'), { id: 'each', type: 'iterator', over: { $formula: 'x' }, steps: [wait('deep')] }] },
      { when: 'FALSE', steps: [] },
    ],
  },
  wait('last'),
];
const ids = (steps: readonly WorkflowStep[]): string[] => allSteps(steps).map((s) => s.id);

describe('steps inside steps', () => {
  it('are added, changed and removed where they are, and nothing else is touched', () => {
    expect(ids(insertStep(TREE, { block: { step: 'choose', path: 1 }, index: 0 }, wait('new')))).toEqual([
      'first',
      'choose',
      'a',
      'each',
      'deep',
      'new',
      'last',
    ]);
    const other = insertStep(TREE, { block: { step: 'choose', path: 'otherwise' }, index: 0 }, wait('else'));
    expect(other[1]).toMatchObject({ otherwise: [{ id: 'else' }] });
    expect(removeStep(other, 'else')[1]).toEqual(TREE[1]);
    expect(ids(insertStep(TREE, { block: { step: 'each', path: 'items' }, index: 1 }, wait('new')))).toEqual([
      'first',
      'choose',
      'a',
      'each',
      'deep',
      'new',
      'last',
    ]);
    expect(ids(removeStep(TREE, 'each'))).toEqual(['first', 'choose', 'a', 'last']);
    const changed = changeStep(TREE, 'deep', { ...wait('deep'), for: 'PT2H' });
    expect(allSteps(changed).find((s) => s.id === 'deep')).toMatchObject({ for: 'PT2H' });
    expect(changed[0]).toBe(TREE[0]);
    expect(changed[2]).toBe(TREE[2]);
  });

  it('know what holds them and what came before', () => {
    expect(wayTo(TREE, 'deep')?.map((w) => [w.holder?.id, w.before.map((s) => s.id)])).toEqual([
      [undefined, ['first']],
      ['choose', ['a']],
      ['each', []],
    ]);
    expect(wayTo(TREE, 'gone')).toBeUndefined();
  });

  it('change places within their own list only', () => {
    expect(ids(moveStep(TREE, 'each', -1))).toEqual(['first', 'choose', 'each', 'deep', 'a', 'last']);
    expect(moveStep(TREE, 'first', -1)).toEqual(TREE);
    expect(neighbours(TREE, 'a')).toEqual({ before: false, after: true });
    expect(neighbours(TREE, 'deep')).toEqual({ before: false, after: false });
  });

  it('are copied with names of their own, which the formulas inside follow', () => {
    const find: WorkflowStep = { id: 'find', type: 'recordFind', object: 'custom.job' };
    const each: WorkflowStep = {
      id: 'each',
      type: 'iterator',
      over: { $formula: 'find' },
      steps: [
        { id: 'made', type: 'recordCreate', object: 'custom.job', values: { title: { $formula: 'item.made & "made" & find' } } },
        { id: 'check', type: 'onlyIf', when: 'made.total > 1 AND item.total > COUNT(find)' },
      ],
    };
    const r = duplicateStep([find, each], 'each');
    expect(r?.copy).toBe('each2');
    expect(r?.steps.slice(0, 2)).toEqual([find, each]);
    expect(r?.steps[2]).toEqual({
      id: 'each2',
      type: 'iterator',
      over: { $formula: 'find' },
      steps: [
        { id: 'made2', type: 'recordCreate', object: 'custom.job', values: { title: { $formula: 'item.made & "made" & find' } } },
        { id: 'check2', type: 'onlyIf', when: 'made2.total > 1 AND item.total > COUNT(find)' },
      ],
    });
  });
});

describe('schedules in words', () => {
  it('are kept as cron and read back the same', () => {
    for (const [cron, text] of [
      ['* * * * *', 'Every minute'],
      ['*/10 * * * *', 'Every 10 minutes'],
      ['30 * * * *', 'Every hour, at 30 past'],
      ['15 7 * * *', 'Every day at 07:15'],
      ['0 8 * * 1-5', 'Every weekday at 08:00'],
      ['0 18 * * 5,6,0', 'Every Friday, Saturday and Sunday at 18:00'],
      ['0 6 31 * *', 'On day 31 of each month at 06:00'],
    ] as const) {
      const plan = planOf(cron);
      expect(plan && cronOf(plan)).toBe(cron);
      expect(scheduleText(cron)).toBe(text);
    }
  });

  it('are left as cron when they say more', () => {
    for (const cron of ['*/7 * * * *', '0 8,12 * * 1', '0 8 1 1 *', '0 8 1 * 1', '0 8-17 * * *', 'soon'])
      expect(planOf(cron)).toBeUndefined();
  });
});
