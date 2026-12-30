import { expect, it } from 'vitest';
import { DEFAULT_WORKSPACE_SETTINGS } from '@ew/shared/contracts';
import { printed } from '../../src/domain/printed';

it('leaves out details and totals without a value', () => {
  const held: Record<string, string> = { due: '10/01/2027', total: 'KES 38,000.00' };
  const page = printed(
    {
      name: 'Quote',
      object: 't.quote',
      fields: [{ field: 'due' }, { field: 'place' }],
      totals: [{ field: 'discount' }, { field: 'total', label: 'To pay' }],
    },
    { number: 'Q-1', text: (path) => held[path] ?? '', label: (path) => path, tables: [] },
    { ...DEFAULT_WORKSPACE_SETTINGS, name: 'Tamasha Hire' },
  );
  expect(page.details).toEqual([{ label: 'due', value: '10/01/2027' }]);
  expect(page.totals).toEqual([{ label: 'To pay', value: 'KES 38,000.00' }]);
});
