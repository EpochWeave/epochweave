import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { propsIssues, referenceIssues } from '../../src/domain/checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const object = (key: string, extra: Record<string, unknown> = {}) =>
  c(`object:${key}`, 'object', { key, labelSingular: key, labelPlural: key, ...extra });
const field = (o: string, key: string, type = 'text', extra: Record<string, unknown> = {}) =>
  c(`field:${o}.${key}`, 'field', { object: o, key, type, label: key, ...extra });

const doc = c('layout:t.document', 'layout', {
  name: 'Document',
  template: 'document',
  elements: [
    { id: 'main', kind: 'section', label: 'Details' },
    { id: 'customer', kind: 'field', parent: 'main', field: 'customer' },
    { id: 'valid', kind: 'field', parent: 'main', field: 'validUntil' },
    { id: 'overview', kind: 'tab', label: 'Document' },
    { id: 'paper', kind: 'block', parent: 'overview', block: 'document', fields: ['customer'], totals: ['total'] },
    {
      id: 'figs',
      kind: 'block',
      parent: 'overview',
      block: 'highlights',
      figures: [
        { id: 'n', count: 't.line' },
        { id: 't', field: 'total' },
      ],
    },
  ],
});
const base = [
  object('t.invoice', { layout: 'layout:t.document' }),
  field('t.invoice', 'customer'),
  field('t.invoice', 'total', 'money'),
  object('t.quote', { layout: 'layout:t.document' }),
  field('t.quote', 'customer'),
  field('t.quote', 'total', 'money'),
  field('t.quote', 'validUntil', 'date'),
  object('t.line'),
  field('t.line', 'invoice', 'relation', { target: 't.invoice', parent: true }),
  doc,
];
const codes = (issues: { code: string; message: string }[]): string[] => issues.map((i) => `${i.code}: ${i.message}`);

describe('layout checks', () => {
  it('accept a layout shared by two objects, each skipping fields it lacks', () => {
    const all = new Map(base);
    expect(propsIssues(all)).toEqual([]);
    expect(referenceIssues(all)).toEqual([]);
  });

  it('reject fields none of its objects have, misplaced elements and missing objects', () => {
    const broken = c('layout:t.document', 'layout', {
      name: 'Document',
      template: 'document',
      elements: [
        { id: 'main', kind: 'section' },
        { id: 'oops', kind: 'field', parent: 'nowhere', field: 'customer' },
        { id: 'ghost', kind: 'field', parent: 'main', field: 'ghost' },
        { id: 'tab', kind: 'tab' },
        { id: 'loose', kind: 'block', block: 'timeline' },
        { id: 'rel', kind: 'block', parent: 'tab', block: 'related', object: 't.missing' },
        { id: 'run', kind: 'action', action: 'workflow', ref: 'workflow:t.none' },
      ],
    });
    expect(codes(referenceIssues(new Map([...base, broken])))).toEqual([
      'BROKEN_REFERENCE: layout:t.document: field element "oops" must sit in a section',
      'BROKEN_REFERENCE: layout:t.document: "ghost" is not a field of t.invoice, t.quote',
      'BROKEN_REFERENCE: layout:t.document: block "loose" must sit in a tab',
      'BROKEN_REFERENCE: layout:t.document: block "rel" shows "t.missing", which does not exist',
      'BROKEN_REFERENCE: layout:t.document: action "run" runs a workflow that does not exist',
    ]);
  });

  it('reject an object that points to a missing layout, a missing picture field, and parent on a non-relation', () => {
    const all = new Map([
      object('t.person', { layout: 'layout:t.none', picture: { kind: 'person', field: 'photo' } }),
      field('t.person', 'name', 'text', { parent: true }),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: object:t.person uses layout "layout:t.none", which does not exist',
      'BROKEN_REFERENCE: object:t.person takes its picture from "photo", which it does not have',
      'INVALID_PROPS: field:t.person.name: only a relation can mark its record as part of another',
    ]);
  });
});

describe('navigation and screen checks', () => {
  it('accept a sound sidebar and till', () => {
    const all = new Map([
      ...base,
      field('t.line', 'product', 'relation', { target: 't.invoice' }),
      field('t.line', 'qty', 'integer'),
      c('screen:t.till', 'screen', {
        name: 'Till',
        elements: [
          { id: 'pick', kind: 'tiles', object: 't.quote', subtitle: 'total' },
          {
            id: 'basket',
            kind: 'basket',
            object: 't.invoice',
            total: 'total',
            lines: { object: 't.line', via: 'invoice', item: 'product', quantity: 'qty' },
          },
        ],
      }),
      c('navigation:workspace', 'navigation', {
        elements: [
          { id: 'money', kind: 'folder', label: 'Money' },
          { id: 'inv', kind: 'object', object: 't.invoice', parent: 'money' },
          { id: 'till', kind: 'screen', screen: 'screen:t.till' },
          { id: 'docs', kind: 'link', label: 'Help', url: 'https://example.com/help' },
          { id: 'home', kind: 'page', page: 'home' },
        ],
      }),
    ]);
    expect(propsIssues(all)).toEqual([]);
    expect(referenceIssues(all)).toEqual([]);
  });

  it('find broken sidebars and screens', () => {
    const all = new Map([
      ...base,
      c('screen:t.till', 'screen', {
        name: 'Till',
        elements: [
          { id: 'basket', kind: 'basket', object: 't.invoice', total: 'sum', lines: { object: 't.line', via: 'order', item: 'item' } },
        ],
      }),
      c('navigation:workspace', 'navigation', {
        elements: [
          { id: 'inv', kind: 'object', object: 't.gone', parent: 'inv2' },
          { id: 'inv2', kind: 'object', object: 't.invoice' },
          { id: 'till', kind: 'screen' },
          { id: 'v', kind: 'view', view: 'view:t.none' },
        ],
      }),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: navigation:workspace: "inv" sits in "inv2", which is not a folder',
      'BROKEN_REFERENCE: navigation:workspace: "inv" opens "t.gone", which does not exist',
      'BROKEN_REFERENCE: navigation:workspace: "till" needs "screen"',
      'BROKEN_REFERENCE: navigation:workspace: "v" opens view:t.none, which does not exist',
      'BROKEN_REFERENCE: screen:t.till: "sum" is not a field of t.invoice',
      'BROKEN_REFERENCE: screen:t.till: "order" is not a field of t.line',
      'BROKEN_REFERENCE: screen:t.till: "item" is not a field of t.line',
    ]);
  });

  it('reject an http link in the sidebar', () => {
    const all = new Map([c('navigation:workspace', 'navigation', { elements: [{ id: 'x', kind: 'link', url: 'http://example.com' }] })]);
    expect(propsIssues(all).map((i) => i.code)).toEqual(['INVALID_PROPS']);
  });
});

describe('interface checks', () => {
  const use = (fields: Record<string, unknown>, saves: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    c('screen:t.shelf', 'screen', {
      name: 'Shelf',
      elements: [],
      interface: { key: 'acme.shelf', version: '1.0.0', object: 't.invoice', fields, options: {}, saves, ...more },
    });
  it('keep a field that a screen shows or saves in from being removed', () => {
    const good = use({ name: { field: 'customer' } }, { object: 't.quote', fields: { who: 'customer' } });
    expect(referenceIssues(new Map([...base, good])).filter((i) => i.componentId === 'screen:t.shelf')).toEqual([]);
    const bad = use({ name: { field: 'gone' } }, { object: 't.lost', fields: { who: 'customer' } });
    expect(
      referenceIssues(new Map([...base, bad]))
        .filter((i) => i.componentId === 'screen:t.shelf')
        .map((i) => i.message),
    ).toEqual(['screen:t.shelf: "gone" is not a field of t.invoice', 'screen:t.shelf: its interface uses "t.lost", which does not exist']);
    const ruled = use(
      { name: { field: 'customer' } },
      { object: 't.quote', fields: {}, lines: { object: 't.line', parent: 'was', fields: {} } },
      {
        extra: ['seen'],
        rules: [{ id: 'a', on: 'sent', if: { field: 'looked', op: 'is', value: 'x' }, do: 'set', field: 'changed', with: 'y' }],
      },
    );
    const said = referenceIssues(new Map([...base, ruled])).filter((i) => i.componentId === 'screen:t.shelf');
    for (const f of ['seen', 'looked', 'changed'])
      expect(said.map((i) => i.message).join()).toContain(`"${f}" is not a field of t.invoice`);
    expect(said.map((i) => i.message).join()).toMatch(/"was" is not a field of t\.line|"t\.line", which does not exist/);
  });
});

describe('lines block columns', () => {
  const lineLayout = c('layout:t.entry', 'layout', {
    name: 'Entry',
    template: 'standard',
    elements: [
      { id: 'tab', kind: 'tab' },
      { id: 'lines', kind: 'block', parent: 'tab', block: 'lines', columns: ['account', 'debit', 'nope'], totals: ['total'] },
    ],
  });
  const all = new Map([
    object('t.entry', { layout: 'layout:t.entry' }),
    field('t.entry', 'total', 'money'),
    object('t.line'),
    field('t.line', 'entry', 'relation', { target: 't.entry', parent: true }),
    field('t.line', 'account'),
    field('t.line', 'debit', 'money'),
    lineLayout,
  ]);

  it('are fields of the line objects, not of the page’s object', () => {
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: layout:t.entry: "nope" is not a field of the lines of t.entry (t.line)',
    ]);
  });
});
