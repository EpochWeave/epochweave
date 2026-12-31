import { blueprintSchema } from '@ew/composer/blueprint';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WorkDetail } from '../src/features/setup/details';
import { changesSaid, chosenBlueprint, draftSaid, workOf } from '../src/features/setup/domain/draft';
import { filledText, workText } from '../src/features/setup/domain/work-words';

const bp = blueprintSchema.parse({
  summary: 'A shop',
  objects: [
    {
      name: 'Order',
      plural: 'Orders',
      fields: [
        { name: 'Number', type: 'text' },
        {
          name: 'Total',
          type: 'money',
          calculated: { formula: '[Lines] - [Discount]', sums: [{ name: 'Lines', of: 'Order lines', field: 'Amount' }] },
        },
        { name: 'Price', type: 'money', copiedFrom: 'Item.Price' },
      ],
    },
    { name: 'Call', plural: 'Calls', fields: [{ name: 'About', type: 'text' }] },
  ],
  documents: [
    { name: 'Invoice', of: 'Order', to: 'Customer', tables: [{ of: 'Order lines', columns: ['Item', 'Amount'] }], totals: ['Total'] },
  ],
  reports: [
    {
      name: 'Sales',
      parts: [
        { title: 'By month', of: 'Orders', show: 'line', measures: [{ is: 'sum', field: 'Total' }], by: 'Day', every: 'month' },
        { title: 'Calls', of: 'Calls', show: 'number' },
      ],
    },
  ],
  workflows: [
    {
      name: 'Big orders',
      when: { event: 'moved', object: 'Order', to: 'Confirmed' },
      only: [{ field: 'Total', is: 'greaterOrEqual', value: '5000 KES' }],
      steps: [
        { do: 'notify', roles: ['Owner'], title: 'Big order {Number}' },
        { do: 'create', object: 'Call', values: { About: 'Thank them' } },
      ],
    },
    {
      name: 'Tomorrow',
      when: { event: 'schedule', object: 'Order', at: '08:00' },
      only: [{ field: 'Day', is: 'equal', daysFromToday: 1 }],
      steps: [{ do: 'wait', hours: 48 }],
    },
  ],
});
const nothingOff = { objects: [], rules: [], modules: [], work: [] };

describe('a draft with documents, reports and workflows', () => {
  it('says what it holds and what changed', () => {
    expect(draftSaid(bp)).toBe('2 records, one document, one report and 2 workflows');
    const { documents: _gone, ...rest } = bp;
    expect(changesSaid(bp, { ...rest, workflows: bp.workflows?.slice(0, 1) ?? [] })).toBe('Done: I took out Invoice, Tomorrow.');
  });

  it('leaves out what people unticked, and what is about a record they left out', () => {
    expect(chosenBlueprint(bp, nothingOff)).toEqual(bp);
    expect(workOf(chosenBlueprint(bp, { ...nothingOff, work: ['report/Sales', 'workflow/Tomorrow'] })).map((w) => w.name)).toEqual([
      'Invoice',
      'Big orders',
    ]);
    const noCalls = chosenBlueprint(bp, { ...nothingOff, objects: ['Call'] });
    expect(noCalls.reports?.[0]?.parts.map((p) => p.title)).toEqual(['By month']);
    expect(noCalls.workflows?.[0]?.steps.map((s) => s.do)).toEqual(['notify']);
    expect(workOf(chosenBlueprint(bp, { ...nothingOff, objects: ['Order'] })).map((w) => w.name)).toEqual(['Sales']);
  });

  it('is said in plain words', () => {
    expect(bp.objects[0]?.fields.map(filledText)).toEqual([
      undefined,
      'Worked out: Lines - Discount, where Lines is the amount of all Order lines',
      'Filled in from the price of the item',
    ]);
    expect(workText(bp, { kind: 'document', name: 'Invoice' })).toEqual([
      { label: 'Prints', lines: ['One Order'] },
      { label: 'Addressed to', lines: ['Customer'] },
      { label: 'Order lines', lines: ['A table with Item and Amount'] },
      { label: 'Totals', lines: ['Total'] },
    ]);
    expect(workText(bp, { kind: 'report', name: 'Sales' }).flatMap((s) => s.lines)).toEqual([
      'A line over time: total of Orders by day, each month',
      'One figure: how many Calls',
    ]);
    expect(workText(bp, { kind: 'workflow', name: 'Tomorrow' }).flatMap((s) => s.lines)).toEqual([
      'Every day at 08:00, for each of Order where Day is tomorrow',
      '2 days',
    ]);
    render(<WorkDetail blueprint={bp} work={{ kind: 'workflow', name: 'Big orders' }} />);
    expect(screen.getByText('When a record of Order becomes Confirmed where Total is at least 5000 KES')).toBeDefined();
    expect(screen.getByText('Tell everyone with the role Owner')).toBeDefined();
    // A value of the record is said in words, not in the braces it was written with.
    expect(screen.getByText('Number')).toBeDefined();
    expect(screen.getByText('About: Thank them')).toBeDefined();
  });
});
