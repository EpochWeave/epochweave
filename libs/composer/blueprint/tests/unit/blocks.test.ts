import { describe, expect, it } from 'vitest';
import { blueprintSchema, changeBlueprint, compileBlueprint, type Blueprint, type BlueprintInput, type Compiled } from '../../src';

const base: BlueprintInput = {
  summary: 'Hire',
  objects: [
    {
      name: 'Tool',
      plural: 'Tools',
      fields: [
        { name: 'Name', type: 'text', required: true, unique: true },
        { name: 'Owned', type: 'integer', startsWith: 1 },
        { name: 'Photo', type: 'image' },
      ],
    },
    {
      name: 'Hire',
      plural: 'Hires',
      fields: [
        { name: 'Number', type: 'text', required: true, numbered: { pattern: 'H-{####}', when: 'Out' } },
        { name: 'From', type: 'date', startsWith: 'today' },
        { name: 'Until', type: 'date', remindDaysBefore: 1 },
        { name: 'Deposit', type: 'money', currency: 'KES', startsWith: 500 },
        { name: 'Pieces out', type: 'integer', calculated: { formula: '[P]', sums: [{ name: 'P', of: 'Lines', field: 'Pieces' }] } },
        { name: 'Room', type: 'integer', calculated: { formula: '10 - [Pieces out]' } },
        { name: 'Note', type: 'text', opensWhenLocked: true },
      ],
      statusFlow: {
        name: 'Stages',
        start: 'Booked',
        states: [{ name: 'Booked' }, { name: 'Out', locked: true }, { name: 'Closed', final: true }],
        moves: [
          { name: 'Hand out', from: 'Booked', to: 'Out' },
          { name: 'Close', from: 'Booked', to: 'Closed', roles: ['Owner'] },
          { name: 'Close', from: 'Out', to: 'Closed', roles: ['Owner'] },
        ],
      },
      rules: [
        { name: 'Fits the van', conditions: [{ field: 'Room', is: 'greaterOrEqual', value: 0 }], message: 'Too many' },
        { name: 'Dates', conditions: [{ field: 'Until', is: 'greater', otherField: 'From' }], message: 'Dates' },
        { name: 'Has a note', move: 'Close', conditions: [{ field: 'Note', is: 'filled' }], message: 'Say why' },
      ],
    },
    {
      name: 'Line',
      plural: 'Lines',
      fields: [
        { name: 'Hire', type: 'relation', linksTo: 'Hire', partOf: true },
        { name: 'Tool', type: 'relation', linksTo: 'Tool' },
        { name: 'Pieces', type: 'integer' },
      ],
      limited: {
        what: 'Tool',
        outOf: 'Owned',
        quantity: 'Pieces',
        from: 'Hire.From',
        to: 'Hire.Until',
        stages: ['Booked'],
        untilBack: ['Out'],
      },
    },
  ],
};
const compile = (bp: BlueprintInput): Compiled =>
  compileBlueprint(blueprintSchema.parse(bp), [], {}, { roles: [{ key: 'owner', label: 'Owner' }] });
const props = (c: Compiled, id: string): Record<string, unknown> => {
  const entry = c.ops.find((o) => o.entry.id === id)?.entry;
  return entry?.op === 'define' ? entry.props : {};
};

describe('blocks a blueprint can use', () => {
  const c = compile(base);

  it('say how fields start, are numbered, stay different, remind and stay open', () => {
    expect(c.problems).toEqual([]);
    expect(props(c, 'field:custom.tool.name')).toMatchObject({ unique: true });
    expect(props(c, 'field:custom.tool.owned')).toMatchObject({ defaultValue: 1 });
    expect(props(c, 'field:custom.hire.from')).toMatchObject({ defaultValue: 'today' });
    expect(props(c, 'field:custom.hire.deposit')).toMatchObject({ defaultValue: { amount: '500', currency: 'KES' } });
    expect(props(c, 'field:custom.hire.number')).toMatchObject({ sequence: { pattern: 'H-{####}', on: 'out' } });
    expect(props(c, 'field:custom.hire.number')).not.toHaveProperty('required');
    expect(props(c, 'field:custom.hire.until')).toMatchObject({ remind: 1 });
    expect(props(c, 'field:custom.hire.note')).toMatchObject({ editableWhenLocked: true });
  });

  it('lock a stage, keep a move to a role, and guard it from every stage it leaves', () => {
    const { states } = props(c, 'flow:custom.hire.stages') as {
      states: Record<string, { lock?: boolean; on?: Record<string, { roles?: string[]; guard?: string }> }>;
    };
    expect(states['out']?.lock).toBe(true);
    const guarded = { roles: ['owner'], guard: 'model:custom.hire.closeRules' };
    expect(states['booked']?.on?.['close']).toMatchObject(guarded);
    expect(states['out']?.on?.['close']).toMatchObject(guarded);
  });

  it('never promise more than there is', () => {
    expect(props(c, 'object:custom.line')['capacity']).toEqual({
      resource: 'tool',
      quantity: 'pieces',
      from: 'hire.from',
      to: 'hire.until',
      limit: 'owned',
      while: { field: 'hire.status', in: ['booked', 'out'] },
      openWhile: ['out'],
    });
  });

  it('hold a rule about what other records add up to against those records too', () => {
    expect(props(c, 'model:custom.hire.saveRules')['alwaysHold']).toEqual(['rule1']);
  });

  it('say what they name that is not there', () => {
    const [tool, hire, line] = base.objects;
    if (!tool || !hire || !line) throw new Error('No objects');
    const { problems } = compile({
      ...base,
      objects: [
        { ...tool, fields: [...tool.fields, { name: 'Code', type: 'text', numbered: { pattern: 'T-1' } }] },
        hire,
        { ...line, limited: { what: 'Room', from: 'Hire.From', to: 'Hire.Until' } },
      ],
    });
    expect(problems).toEqual([
      expect.stringContaining('Tool, Code: "T-1" is not a pattern for numbers'),
      'Line, limited: Line has no link field "Room"',
    ]);
  });
});

describe('a change to a blueprint', () => {
  it('leaves everything that it does not name as it was', () => {
    const bp: Blueprint = blueprintSchema.parse(base);
    const [tool] = bp.objects;
    if (!tool) throw new Error('No objects');
    const changed = changeBlueprint(bp, {
      objects: [{ ...tool, plural: 'Machines' }],
      reports: [{ name: 'Hires', parts: [{ title: 'All', of: 'Hires', show: 'number' }] }],
      remove: [{ what: 'object', name: 'Line' }],
    });
    expect(changed?.objects.map((o) => o.plural)).toEqual(['Machines', 'Hires']);
    expect(changed?.objects[1]).toEqual(bp.objects[1]);
    expect(changed?.reports?.map((r) => r.name)).toEqual(['Hires']);
  });

  it('that leaves nothing is no blueprint', () => {
    const bp = blueprintSchema.parse(base);
    expect(changeBlueprint(bp, { remove: bp.objects.map((o) => ({ what: 'object' as const, name: o.name })) })).toBeUndefined();
  });
});
