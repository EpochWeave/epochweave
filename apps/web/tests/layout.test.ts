import { describe, expect, it } from 'vitest';
import { documentTables } from '../src/features/records/page/block-columns';
import {
  addElement,
  avatarTint,
  blockChoices,
  childrenOf,
  generateLayout,
  initials,
  layoutFor,
  moveElement,
  patchElement,
  removeElement,
  reparent,
  sectionFields,
  shows,
  templateFor,
} from '../src/shared/metadata/layout';
import { WorkspaceMeta, type Component } from '../src/shared/metadata/metadata';
import { addNav, defaultNavigation, navigationElements, navigationTree, removeNav } from '../src/features/sidebar/domain/navigation';

const c = (id: string, type: Component['type'], props: Record<string, unknown>, definedBy = 'module:shop'): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy,
  propSources: {},
});
const object = (key: string, extra: Record<string, unknown> = {}) =>
  c(`object:shop.${key}`, 'object', { key: `shop.${key}`, labelSingular: key, labelPlural: `${key}s`, ...extra });
const field = (o: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  c(`field:shop.${o}.${key}`, 'field', { object: `shop.${o}`, key, type, label: key, ...extra });

const components: Component[] = [
  object('person', { titleField: 'name', picture: { kind: 'person', field: 'photo' } }),
  field('person', 'name', 'text'),
  field('person', 'email', 'email'),
  field('person', 'photo', 'url'),
  field('person', 'since', 'date'),
  object('invoice', { titleField: 'number', layout: 'layout:shop.document' }),
  field('invoice', 'number', 'text'),
  field('invoice', 'customer', 'relation', { target: 'shop.person' }),
  field('invoice', 'total', 'money'),
  field('invoice', 'status', 'status'),
  object('quote', { titleField: 'number', layout: 'layout:shop.document' }),
  field('quote', 'number', 'text'),
  field('quote', 'validUntil', 'date'),
  object('line', { hidden: true }),
  field('line', 'invoice', 'relation', { target: 'shop.invoice', parent: true }),
  field('line', 'amount', 'money'),
  object('ticket', { titleField: 'subject' }),
  field('ticket', 'subject', 'text'),
  field('ticket', 'requester', 'relation', { target: 'shop.person' }),
  object('message', { hidden: true }),
  field('message', 'ticket', 'relation', { target: 'shop.ticket', parent: true }),
  field('message', 'body', 'longText'),
  c('flow:shop.invoice', 'flow', {
    object: 'shop.invoice',
    field: 'status',
    name: 'Invoice',
    initial: 'draft',
    states: { draft: { on: { send: { target: 'sent' } } }, sent: { type: 'final' } },
  }),
  c('model:shop.total', 'model', {
    name: 'Total',
    object: 'shop.invoice',
    purpose: 'calculation',
    on: 'save',
    elements: [{ id: 't', kind: 'value', name: 'total', formula: '1' }],
  }),
  c('layout:shop.document', 'layout', {
    name: 'Document',
    template: 'document',
    elements: [
      { id: 'details', kind: 'section', label: 'Details' },
      { id: 'customer', kind: 'field', parent: 'details', field: 'customer' },
      { id: 'valid', kind: 'field', parent: 'details', field: 'validUntil', position: 0 },
      { id: 'tab', kind: 'tab', label: 'Document' },
      { id: 'paper', kind: 'block', parent: 'tab', block: 'document', showWhen: { stages: ['sent'] } },
    ],
  }),
  c('screen:shop.till', 'screen', { name: 'Till', elements: [{ id: 't', kind: 'tiles', object: 'shop.invoice' }] }),
];
const meta = new WorkspaceMeta({ version: 3, modules: [], components, tenantEntries: [] });

describe('templates and generated layouts', () => {
  it('pick a template from what the object is and what is part of it', () => {
    expect(templateFor(meta, 'shop.person')).toBe('person');
    expect(templateFor(meta, 'shop.invoice')).toBe('document');
    expect(templateFor(meta, 'shop.ticket')).toBe('work');
    expect(templateFor(meta, 'shop.quote')).toBe('standard');
  });

  it('give a person contact fields first, without the photo or the name', () => {
    const l = generateLayout(meta, 'shop.person');
    expect(l.generated).toBe(true);
    expect(l.id).toBe('layout:custom.shop_person');
    expect(childrenOf(l.elements, 'section').map((s) => s.label)).toEqual(['Contact', 'Details']);
    expect(sectionFields(meta, 'shop.person', l.elements, 'contact').map((f) => f.props.key)).toEqual(['email']);
    expect(sectionFields(meta, 'shop.person', l.elements, 'details').map((f) => f.props.key)).toEqual(['since']);
  });

  it('give a document its stage list, totals, the paper and the lines', () => {
    const l = generateLayout(meta, 'shop.invoice');
    expect(childrenOf(l.elements, 'section').map((s) => s.id)).toEqual(['stage', 'details', 'totals']);
    expect(sectionFields(meta, 'shop.invoice', l.elements, 'totals').map((f) => f.props.key)).toEqual(['total']);
    expect(childrenOf(l.elements, 'tab').map((t) => t.label)).toEqual(['Document', 'Lines', 'History']);
    expect(l.elements.find((e) => e.id === 'paper')).toMatchObject({ block: 'document', fields: ['customer'], totals: ['total'] });
  });

  it('give a document every kind of line that has a price', () => {
    const part = (key: string): Component[] => [
      c(`object:shop.${key}`, 'object', { key: `shop.${key}`, labelSingular: key, labelPlural: `${key}s` }),
      c(`field:shop.${key}.invoice`, 'field', {
        object: `shop.${key}`,
        key: 'invoice',
        type: 'relation',
        label: 'Invoice',
        target: 'shop.invoice',
        parent: true,
      }),
      c(`field:shop.${key}.price`, 'field', { object: `shop.${key}`, key: 'price', type: 'money', label: 'Price' }),
    ];
    const two = new WorkspaceMeta({ version: 3, modules: [], components: [...components, ...part('part')], tenantEntries: [] });
    const l = generateLayout(two, 'shop.invoice');
    expect(l.elements.find((e) => e.id === 'paper')?.tables).toHaveLength(1);
    expect(l.elements.filter((e) => e.block === 'lines')).toHaveLength(2);
    expect(
      documentTables(two, 'shop.invoice', { id: 'x', kind: 'block', block: 'document', object: 'shop.part', columns: ['price'] }),
    ).toEqual([{ object: 'shop.part', title: 'parts', via: 'invoice', columns: ['price'] }]);
  });

  it('give a ticket its conversation, and a person the records that link to them', () => {
    expect(generateLayout(meta, 'shop.ticket').elements.some((e) => e.block === 'conversation')).toBe(true);
    const related = generateLayout(meta, 'shop.person').elements.filter((e) => e.block === 'related');
    expect(related.map((e) => [e.object, e.via])).toEqual([
      ['shop.invoice', 'customer'],
      ['shop.ticket', 'requester'],
    ]);
  });

  it('use a shared layout, skipping fields an object does not have', () => {
    const inv = layoutFor(meta, 'shop.invoice');
    expect(inv).toMatchObject({ generated: false, id: 'layout:shop.document', usedBy: ['shop.invoice', 'shop.quote'] });
    expect(sectionFields(meta, 'shop.invoice', inv.elements, 'details').map((f) => f.props.key)).toEqual(['customer']);
    expect(sectionFields(meta, 'shop.quote', inv.elements, 'details').map((f) => f.props.key)).toEqual(['validUntil']);
  });

  it('show blocks only where they belong', () => {
    const paper = layoutFor(meta, 'shop.invoice').elements.find((e) => e.id === 'paper');
    if (!paper) throw new Error('no paper');
    expect(shows(paper, { stage: 'draft' })).toBe(false);
    expect(shows(paper, { stage: 'sent' })).toBe(true);
    const { showWhen: _s, ...rest } = paper;
    expect(shows({ ...rest, drawer: false }, { drawer: true })).toBe(false);
    expect(shows({ id: 'x', kind: 'block', phone: false }, { phone: true })).toBe(false);
  });

  it('offer blocks that fit the object', () => {
    expect(blockChoices(meta, 'shop.invoice')).toEqual(['highlights', 'lines', 'document', 'conversation', 'timeline', 'runs']);
    expect(blockChoices(meta, 'shop.person')).toEqual(['highlights', 'related', 'timeline', 'runs']);
  });

  it('know which fields are calculated, so forms never ask for them', () => {
    expect([...meta.calculatedFields('shop.invoice')]).toEqual(['total']);
    expect(meta.formFields('shop.invoice').map((f) => f.props.key)).toEqual(['number', 'customer']);
  });
});

describe('editing a layout', () => {
  const base = layoutFor(meta, 'shop.invoice').elements;
  it('moves an element among its siblings and renumbers them', () => {
    const moved = moveElement(base, 'customer', 1);
    expect(childrenOf(moved, 'field', 'details').map((e) => e.id)).toEqual(['valid', 'customer']);
    expect(moveElement(base, 'nope', 0)).toEqual(base);
  });

  it('moves a field to another section, hides, renames, adds and removes', () => {
    let els = addElement(base, { kind: 'section', label: 'More' });
    const more = els.at(-1)?.id ?? '';
    expect(more).toBe('section_6');
    els = reparent(els, 'customer', more);
    expect(childrenOf(els, 'field', more).map((e) => e.id)).toEqual(['customer']);
    els = patchElement(els, 'customer', { hidden: true, label: undefined });
    expect(els.find((e) => e.id === 'customer')).toEqual({
      id: 'customer',
      kind: 'field',
      parent: more,
      field: 'customer',
      position: 0,
      hidden: true,
    });
    els = addElement(els, { id: 'customer', kind: 'field', parent: more, field: 'customer' });
    expect(els.at(-1)?.id).toBe('customer_2');
    expect(removeElement(els, more).some((e) => e.parent === more || e.id === more)).toBe(false);
  });

  it('adds after the last sibling even when positions have gaps', () => {
    const gappy = [
      { id: 'tab', kind: 'tab' as const, position: 0 },
      { id: 'a', kind: 'block' as const, parent: 'tab', block: 'timeline' as const, position: 10 },
      { id: 'b', kind: 'block' as const, parent: 'tab', block: 'highlights' as const, position: 20 },
    ];
    const els = addElement(gappy, { kind: 'block', parent: 'tab', block: 'runs' });
    expect(childrenOf(els, 'block', 'tab').map((e) => e.block)).toEqual(['timeline', 'highlights', 'runs']);
  });
});

describe('pictures', () => {
  it('use up to two initials and a stable tint', () => {
    expect(initials('Wanjiru Kamau')).toBe('WK');
    expect(initials('  peter  ')).toBe('P');
    expect(initials('Mary Jane Watson')).toBe('MW');
    expect(initials('')).toBe('');
    expect(avatarTint('Wanjiru Kamau')).toBe(avatarTint('Wanjiru Kamau'));
  });
});

describe('the sidebar', () => {
  it('lists objects, screens, then Approvals, Reports and Workflows until someone arranges it', () => {
    expect(defaultNavigation(meta).map((e) => e.id)).toEqual([
      'o_shop_invoice',
      'o_shop_person',
      'o_shop_quote',
      'o_shop_ticket',
      's_shop_till',
      'approvals',
      'reports',
      'runs',
    ]);
    const tree = navigationTree(meta, navigationElements(meta));
    expect(tree.map((e) => e.label)).toEqual(['invoices', 'persons', 'quotes', 'tickets', 'Till', 'Approvals', 'Reports', 'Workflows']);
    expect(tree.find((e) => e.id === 'approvals')?.to).toBe('/approvals');
    expect(tree.find((e) => e.id === 's_shop_till')?.to).toBe('/s/shop.till');
  });

  it('draws an old sidebar without Home, with its inbox as Approvals', () => {
    const old = new WorkspaceMeta({
      version: 4,
      modules: [],
      tenantEntries: [],
      components: [
        ...components,
        c(
          'navigation:workspace',
          'navigation',
          {
            elements: [
              { id: 'home', kind: 'page', page: 'home' },
              { id: 'inbox', kind: 'page', page: 'inbox' },
              { id: 'inv', kind: 'object', object: 'shop.invoice' },
            ],
          },
          'tenant',
        ),
      ],
    });
    const tree = navigationTree(old, navigationElements(old));
    expect(tree.map((e) => [e.id, e.label, e.to])).toEqual([
      ['inbox', 'Approvals', '/approvals'],
      ['inv', 'invoices', '/o/shop.invoice'],
      ['o_shop_person', 'persons', '/o/shop.person'],
      ['o_shop_quote', 'quotes', '/o/shop.quote'],
      ['o_shop_ticket', 'tickets', '/o/shop.ticket'],
      ['s_shop_till', 'Till', '/s/shop.till'],
      // The inbox already stands for Approvals, so only Reports and Workflows join.
      ['reports', 'Reports', '/reports'],
      ['runs', 'Workflows', '/workflows'],
    ]);
  });

  it('keeps a saved order and adds objects created since', () => {
    const saved = new WorkspaceMeta({
      version: 4,
      modules: [],
      tenantEntries: [],
      components: [
        ...components,
        c(
          'navigation:workspace',
          'navigation',
          {
            elements: [
              { id: 'money', kind: 'folder', label: 'Money' },
              { id: 'inv', kind: 'object', object: 'shop.invoice', parent: 'money' },
              { id: 'q', kind: 'object', object: 'shop.quote', hidden: true },
              { id: 'help', kind: 'link', label: 'Help', url: 'https://example.com' },
            ],
          },
          'tenant',
        ),
      ],
    });
    const tree = navigationTree(saved, navigationElements(saved));
    expect(tree.map((e) => [e.label, e.hidden])).toEqual([
      ['Money', false],
      ['quotes', true],
      ['Help', false],
      ['persons', false],
      ['tickets', false],
      ['Till', false],
      ['Approvals', false],
      ['Reports', false],
      ['Workflows', false],
    ]);
    expect(tree[0]?.children.map((e) => e.label)).toEqual(['invoices']);
    expect(tree[2]).toMatchObject({ external: true, to: 'https://example.com' });
  });

  it('adds and removes entries; a removed group leaves its entries', () => {
    const start = defaultNavigation(meta).map((e) => (e.id === 'o_shop_quote' ? { ...e, parent: 'folder' } : e));
    let els = addNav(start, { kind: 'folder', label: 'Sales' }, 'folder');
    const sales = (): string[] | undefined =>
      navigationTree(meta, els)
        .find((e) => e.id === 'folder')
        ?.children.map((e) => e.id);
    expect(sales()).toEqual(['o_shop_quote']);
    els = removeNav(els, 'folder');
    expect(sales()).toBeUndefined();
    expect(els.find((e) => e.id === 'o_shop_quote')?.parent).toBeUndefined();
  });
});

describe('column totals', () => {
  it('add up what the platform works out, never a price beside a quantity', async () => {
    const { relatedColumns, totalColumns } = await import('../src/features/records/page/block-columns');
    const shop = new WorkspaceMeta({
      version: 1,
      modules: [],
      tenantEntries: [],
      components: [
        object('sold', { titleField: 'name' }),
        ...(['name', 'job', 'shelf'] as const).map((k) => field('sold', k, 'text')),
        field('sold', 'quantity', 'decimal'),
        field('sold', 'price', 'money'),
        field('sold', 'amount', 'money'),
        c('model:shop.amount', 'model', {
          name: 'Amount',
          object: 'shop.sold',
          purpose: 'calculation',
          on: 'save',
          elements: [{ id: 'amount', kind: 'value', name: 'amount', formula: 'price * quantity' }],
        }),
      ],
    });
    const columns = relatedColumns(shop, { id: 'x', kind: 'block', block: 'related', object: 'shop.sold' }, undefined);
    expect(columns).toHaveLength(4);
    expect(columns.at(-1)?.props.key).toBe('amount');
    expect(totalColumns(shop, 'shop.sold', shop.fields('shop.sold')).map((f) => f.props.key)).toEqual(['amount']);
    // Where nothing is worked out, amounts people type are what there is to add.
    expect(totalColumns(meta, 'shop.line', meta.fields('shop.line')).map((f) => f.props.key)).toEqual(['amount']);
  });

  it('add amounts exactly, per currency', async () => {
    const { sumAmounts } = await import('../src/shared/format/values');
    const kes = (amount: string) => ({ amount, currency: 'KES' });
    expect(sumAmounts([kes('0.1'), kes('0.2'), kes('45000'), null, 'x'])).toEqual([kes('45000.3')]);
    expect(sumAmounts([kes('19.99'), kes('-20'), { amount: '1.5', currency: 'USD' }])).toEqual([
      kes('-0.01'),
      { amount: '1.5', currency: 'USD' },
    ]);
    expect(sumAmounts([])).toEqual([]);
  });
});

describe('values as text', () => {
  it('turn numbers, true and false into text without looping', async () => {
    const { asText } = await import('../src/shared/format/values');
    expect(asText(3)).toBe('3');
    expect(asText(false)).toBe('false');
    expect(asText(null)).toBe('');
    expect(asText({ a: 1 })).toBe('{"a":1}');
  });
});
