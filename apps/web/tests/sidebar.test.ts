/** What the sidebar holds and in which order: modules as groups, arranging, and what may be changed. */
import { describe, expect, it } from 'vitest';
import type { NavigationElement } from '@ew/shared/contracts';
import { iconFor } from '../src/shared/ui/icons';
import { objectIcon } from '../src/shared/ui/own-icon';
import { WorkspaceMeta, type Component } from '../src/shared/metadata/metadata';
import {
  isCustom,
  isPinned,
  moveRow,
  moveToGroup,
  navigationElements,
  navigationTree,
  notInSidebar,
  pinReport,
  removeNav,
  sidebarParts,
  sidebarRows,
  suggestedNavigation,
  unpinReport,
  type NavEntry,
} from '../src/features/sidebar/domain/navigation';

const c = (id: string, type: Component['type'], props: Record<string, unknown>, from: string): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: from,
  propSources: {},
});
const object = (key: string, label: string, from: string): Component =>
  c(`object:${key}`, 'object', { key, labelSingular: label, labelPlural: label }, from);
const report = (key: string, name: string, from: string, more = {}): Component =>
  c(`report:${key}`, 'report', { name, period: 'none', datasets: {}, elements: [], ...more }, from);
const HIRE = 'module:equipment-hire';
const BOOKS = 'module:accounting';
const hire = [
  object('hire.booking', 'Bookings', HIRE),
  object('hire.item', 'Equipment', HIRE),
  report('hire.today', 'Today', HIRE, { front: true }),
];
const books = [object('books.account', 'Accounts', BOOKS), object('books.profit', 'Profit', BOOKS)];
const workspace = (components: Component[], saved?: NavigationElement[]): WorkspaceMeta =>
  new WorkspaceMeta({
    version: 1,
    modules: [],
    tenantEntries: [],
    components: [...components, ...(saved ? [c('navigation:workspace', 'navigation', { elements: saved }, 'tenant')] : [])],
  });
/** The sidebar in words: loose entries, then "Group: entries". */
const drawn = (meta: WorkspaceMeta, els = navigationElements(meta)): string[] => {
  const { pinned, loose, groups } = sidebarParts(navigationTree(meta, els));
  return [...[...pinned, ...loose].map((e) => e.label), ...groups.map((g) => `${g.label}: ${g.children.map((e) => e.label).join(', ')}`)];
};

describe('a sidebar nobody arranged', () => {
  it('has no groups for one module, and starts with its front report', () => {
    expect(drawn(workspace(hire))).toEqual(['Today', 'Bookings', 'Equipment']);
  });

  it('groups two modules by name, with what the workspace made itself above them', () => {
    expect(drawn(workspace([...hire, ...books, object('custom.van', 'Vans', 'tenant')]))).toEqual([
      'Vans',
      'Equipment hire: Today, Bookings, Equipment',
      'Accounting: Accounts, Profit',
    ]);
  });

  it('puts objects in the group and the order they ask for', () => {
    const placed = (key: string, label: string, position: number, group?: string): Component => ({
      ...object(key, label, 'tenant'),
      props: { key, labelSingular: label, labelPlural: label, sidebar: { position, ...(group !== undefined ? { group } : {}) } },
    });
    const meta = workspace([
      placed('custom.brand', 'Brands', 3, 'Stock'),
      placed('custom.item', 'Items', 2, 'Stock'),
      placed('custom.sale', 'Sales', 1, 'Front desk'),
      placed('custom.customer', 'Customers', 0),
      object('custom.area', 'Areas', 'tenant'),
    ]);
    expect(drawn(meta)).toEqual(['Customers', 'Areas', 'Front desk: Sales', 'Stock: Items, Brands']);
  });

  it('can be gone back to, keeping the reports, links and views people added', () => {
    const link: NavigationElement = { id: 'help', kind: 'link', label: 'Help', url: 'https://example.test', parent: 'mine' };
    const mixed: NavigationElement[] = [
      { id: 'mine', kind: 'folder', label: 'Mine' },
      link,
      { id: 'r_takings', kind: 'report', report: 'report:takings', parent: 'mine' },
      { id: 'o_hire_item', kind: 'object', object: 'hire.item', parent: 'mine' },
    ];
    const meta = workspace([...hire, report('takings', 'Takings', 'tenant')], mixed);
    expect(drawn(meta, suggestedNavigation(meta, navigationElements(meta)))).toEqual(['Today', 'Takings', 'Bookings', 'Equipment', 'Help']);
  });

  it('keeps the platform’s pages apart', () => {
    const { pages } = sidebarParts(navigationTree(workspace(hire), navigationElements(workspace(hire))));
    expect(pages.map((p) => p.label)).toEqual(['Approvals', 'Reports', 'Workflows']);
  });
});

describe('what is in the sidebar without being put there', () => {
  const part = (key: string, of: string, more = {}): Component[] => [
    { ...object(key, key, 'tenant'), props: { key, labelSingular: key, labelPlural: key, ...more } },
    c(`field:${key}.of`, 'field', { object: key, key: 'of', type: 'relation', label: 'Of', target: of, parent: true }, 'tenant'),
  ];
  const team = report('team', 'Team', 'tenant');
  const parts = [
    object('shop.hire', 'Hires', 'tenant'),
    ...part('shop.line', 'shop.hire'),
    ...part('shop.payment', 'shop.hire', { listed: true }),
    ...part('shop.category', 'shop.category'),
    report('takings', 'Takings', 'tenant'),
    team,
  ];
  const meta = workspace(parts);
  const labels = (els: readonly NavigationElement[]): string[] => sidebarRows(navigationTree(meta, els)).map((e) => e.label);

  it('leaves out lines, which are found in their record, and reports', () => {
    expect(drawn(meta)).toEqual(['Hires', 'shop.category', 'shop.payment']);
    const out = notInSidebar(meta, navigationElements(meta));
    expect(out.objects.map((e) => e.object)).toEqual(['shop.line']);
    expect(out.reports.map((e) => e.report)).toEqual(['report:takings', 'report:team']);
  });

  it('holds what people put there, and lets it be taken out again', () => {
    const line = notInSidebar(meta, navigationElements(meta)).objects;
    const saved = [...navigationElements(meta), ...line];
    expect(drawn(workspace(parts, saved))).toContain('shop.line');
    const added = navigationTree(meta, saved).filter((e) => e.added);
    expect(added.map((e) => e.label)).toEqual(['shop.line']);
  });

  it('puts pinned reports first, in the order they were pinned, and unpins them', () => {
    const one = pinReport(navigationElements(meta), 'report:takings');
    const two = pinReport(one, 'report:team');
    expect(labels(two)).toEqual(['Takings', 'Team', 'Hires', 'shop.category', 'shop.payment']);
    expect(isPinned(workspace(parts, two), 'report:team')).toBe(true);
    expect(labels(unpinReport(meta, two, 'report:takings'))).toEqual(['Team', 'Hires', 'shop.category', 'shop.payment']);
  });

  it('hides a module’s front report when it is unpinned, and shows it again', () => {
    const own = workspace(hire);
    const without = unpinReport(own, navigationElements(own), 'report:hire.today');
    expect(isPinned(workspace(hire, without), 'report:hire.today')).toBe(false);
    expect(isPinned(workspace(hire, pinReport(without, 'report:hire.today')), 'report:hire.today')).toBe(true);
  });
});

describe('icons', () => {
  const icon = (labelSingular: string, own?: string): string => objectIcon({ labelSingular, icon: own });

  it('follow the name, whose last word says what a thing is', () => {
    expect(['Customer', 'Tool', 'Hire', 'Hire line', 'Vehicle', 'Job card', 'Loan repayment'].map((n) => icon(n))).toEqual([
      'user',
      'hammer',
      'handshake',
      'list',
      'car',
      'clipboard',
      'wallet',
    ]);
  });

  it('are the chosen one when there is one, and never one that does not exist', () => {
    expect(icon('Customer', 'star')).toBe('star');
    expect(icon('Customer', 'no-such-icon')).toBe('user');
    expect(iconFor(icon('Zzyzx'))).not.toBe(iconFor('table'));
  });
});

describe('an arranged sidebar', () => {
  const yard: NavigationElement[] = [
    { id: 'yard', kind: 'folder', label: 'Yard' },
    { id: 'o_hire_booking', kind: 'object', object: 'hire.booking', parent: 'yard' },
    { id: 'o_hire_item', kind: 'object', object: 'hire.item', parent: 'yard' },
    { id: 'approvals', kind: 'page', page: 'approvals', parent: 'yard' },
    { id: 'r_hire_today', kind: 'report', report: 'report:hire.today' },
  ];

  it('gives a module added later its own group, and leaves the rest', () => {
    expect(drawn(workspace([...hire, ...books], yard))).toEqual(['Today', 'Yard: Bookings, Equipment', 'Accounting: Accounts, Profit']);
  });

  it('puts a new record of a module that was arranged in no group', () => {
    const more = [...hire, ...books, object('hire.van', 'Vans', HIRE)];
    const saved = navigationElements(workspace([...hire, ...books], yard));
    expect(drawn(workspace(more, saved))).toEqual(['Today', 'Vans', 'Yard: Bookings, Equipment', 'Accounting: Accounts, Profit']);
  });

  it('takes a platform page out of the group an older sidebar had it in', () => {
    const meta = workspace(hire, yard);
    expect(sidebarParts(navigationTree(meta, navigationElements(meta))).pages.map((p) => p.id)).toContain('approvals');
  });
});

describe('arranging', () => {
  const meta = workspace([...hire, ...books]);
  const start = navigationElements(meta);
  const rows = (els: readonly NavigationElement[]): NavEntry[] => sidebarRows(navigationTree(meta, els));
  const move = (els: NavigationElement[], id: string, over: string): NavigationElement[] => moveRow(els, rows(els), id, over);

  it('moves an entry within its group and into another', () => {
    expect(drawn(meta, move(start, 'o_hire_item', 'r_hire_today'))).toEqual([
      'Equipment hire: Equipment, Today, Bookings',
      'Accounting: Accounts, Profit',
    ]);
    expect(drawn(meta, move(start, 'o_hire_item', 'o_books_account'))).toEqual([
      'Equipment hire: Today, Bookings',
      'Accounting: Accounts, Equipment, Profit',
    ]);
  });

  it('moves an entry above the first group, where it is in none', () => {
    expect(drawn(meta, move(start, 'r_hire_today', 'm_equipment_hire'))).toEqual([
      'Today',
      'Equipment hire: Bookings, Equipment',
      'Accounting: Accounts, Profit',
    ]);
  });

  it('moves a group with its entries, also when it is dropped on an entry of another', () => {
    const swapped = ['Accounting: Accounts, Profit', 'Equipment hire: Today, Bookings, Equipment'];
    expect(drawn(meta, move(start, 'm_accounting', 'm_equipment_hire'))).toEqual(swapped);
    expect(drawn(meta, move(start, 'm_equipment_hire', 'o_books_profit'))).toEqual(swapped);
  });

  it('puts an entry last in a group, or in none', () => {
    const to = (group: string | undefined): string[] => drawn(meta, moveToGroup(start, rows(start), 'o_hire_booking', group));
    expect(to('m_accounting')[1]).toBe('Accounting: Accounts, Profit, Bookings');
    expect(to(undefined)[0]).toBe('Bookings');
  });

  it('changes nothing for a row that is not there', () => {
    expect(move(start, 'gone', 'm_accounting')).toEqual(start);
    expect(move(start, 'm_accounting', 'gone')).toEqual(start);
  });

  it('keeps the entries of a group that is removed', () => {
    expect(drawn(meta, removeNav(start, 'm_equipment_hire'))).toEqual(['Today', 'Bookings', 'Equipment', 'Accounting: Accounts, Profit']);
  });
});

it('only what people made themselves is theirs to rename or remove', () => {
  const kinds = ['folder', 'link', 'view', 'object', 'report', 'screen', 'page'] as const;
  expect(kinds.filter((kind) => isCustom({ kind }))).toEqual(['folder', 'link', 'view']);
});
