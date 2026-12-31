import { describe, expect, it } from 'vitest';
import { outcome, waitingOn, type Approval } from '../src/features/approvals/domain/approvals';
import { WorkspaceMeta, type Component } from '../src/shared/metadata/metadata';
import { navigationElements, navigationTree } from '../src/features/sidebar/domain/navigation';
import { entryTarget, resolveStart, startPath } from '../src/features/start/domain/start';
import { setDisplayFormats } from '@ew/ui/components';
import { ago, formatMoment, since } from '../src/shared/format/dates';

const c = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'module:shop',
  propSources: {},
});
const meta = new WorkspaceMeta({
  version: 3,
  modules: [],
  tenantEntries: [],
  components: [
    c('object:shop.order', 'object', { key: 'shop.order', labelSingular: 'Order', labelPlural: 'Orders' }),
    c('object:shop.item', 'object', { key: 'shop.item', labelSingular: 'Item', labelPlural: 'Items' }),
    c('report:shop.sales', 'report', { name: 'Sales', period: 'range', datasets: {}, elements: [] }),
    c('report:dashboard.team', 'report', { name: 'Team', kind: 'dashboard', period: 'range', datasets: {}, elements: [] }),
  ],
});
const entries = navigationTree(meta, navigationElements(meta));

describe('start pages', () => {
  it('open what they name, dashboards on the dashboard page', () => {
    expect(startPath('object:shop.order', meta)).toBe('/o/shop.order');
    expect(startPath('report:shop.sales', meta)).toBe('/r/shop.sales');
    expect(startPath('report:dashboard.team', meta)).toBe('/d/dashboard.team');
    expect(startPath('page:approvals', meta)).toBe('/approvals');
    expect(startPath('object:shop.gone', meta)).toBeUndefined();
  });

  it('are offered from the sidebar entries', () => {
    expect(entries.map((e) => entryTarget(e, meta))).toEqual([
      'object:shop.item',
      'object:shop.order',
      'page:approvals',
      'page:reports',
      'page:workflows',
    ]);
  });

  it('open the workspace’s choice, else the first entry; a gone or hidden one falls through', () => {
    expect(resolveStart(meta, entries, 'report:shop.sales')).toBe('/r/shop.sales');
    const unpinned = navigationTree(meta, [
      ...navigationElements(meta),
      { id: 'r', kind: 'report', report: 'report:shop.sales', hidden: true },
    ]);
    expect(resolveStart(meta, unpinned, 'report:shop.sales')).toBe('/o/shop.item');
    expect(resolveStart(meta, entries, undefined)).toBe('/o/shop.item');
    expect(resolveStart(meta, entries, 'object:shop.gone')).toBe('/o/shop.item');
    const hidden = entries.map((e) => (e.object === 'shop.order' ? { ...e, hidden: true } : e));
    expect(resolveStart(meta, hidden, 'object:shop.order')).toBe('/o/shop.item');
    expect(resolveStart(meta, hidden, 'page:approvals')).toBe('/approvals');
    expect(resolveStart(meta, [], undefined)).toBeUndefined();
  });
});

describe('approvals in words', () => {
  const t = (over: Partial<Approval>): Approval => ({
    id: 't',
    runId: 'r',
    kind: 'approval',
    title: 'Approve',
    roles: [],
    users: [],
    status: 'open',
    createdAt: '2026-12-25T08:00:00Z',
    workflow: { id: 'workflow:x', name: 'X' },
    askedBy: null,
    decidedBy: null,
    canAnswer: false,
    ...over,
  });
  it('say who a task waits on', () => {
    const names = new Map([['u1', 'Amina']]);
    expect(waitingOn(t({ roles: ['stock-manager'] }), names)).toBe('Stock manager');
    expect(waitingOn(t({ roles: ['finance'], users: ['u1'] }), names, new Map([['finance', 'Finance team']]))).toBe(
      'Finance team or Amina',
    );
    expect(waitingOn(t({}), names)).toBe('Nobody yet');
  });
  it('say how it ended and how long ago', () => {
    expect(outcome(t({ status: 'done', result: { decision: 'rejected' } }))).toBe('Rejected');
    expect(outcome(t({ status: 'done', kind: 'form' }))).toBe('Filled in');
    expect(outcome(t({ status: 'expired' }))).toBe('Nobody answered in time');
    const now = new Date('2026-12-25T10:00:00Z');
    expect(since('2026-12-25T09:20:00Z', now)).toBe('40 minutes');
    expect(since('2026-12-25T08:00:00Z', now)).toBe('2 hours');
    expect(ago('2026-12-24T10:00:00Z', now)).toBe('yesterday');
    expect(ago('2026-12-25T08:00:00Z', now)).toBe('2 hours ago');
  });
});

describe('a moment', () => {
  const at = '2026-12-30T11:32:00Z';
  const formats = { dateFormat: 'DD/MM/YYYY', timeFormat: '24h', numberFormat: '1,234.56' } as const;
  it('follows the chosen formats, whatever the browser’s language', () => {
    setDisplayFormats(formats);
    expect(formatMoment(at, 'Africa/Nairobi')).toBe('30 Dec 2026, 14:32');
    setDisplayFormats({ ...formats, dateFormat: 'MM/DD/YYYY', timeFormat: '12h' });
    expect(formatMoment(at, 'Africa/Nairobi').replace(/\s/g, ' ')).toBe('Dec 30, 2026, 2:32 PM');
    setDisplayFormats(formats);
  });
});
