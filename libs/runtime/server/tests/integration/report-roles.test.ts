/** Reports kept to some roles: to others they are not there, nor is what was pinned from them. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { ReportProps } from '@ew/shared/contracts';
import { define, openLodge, ROOM, type Lodge, type Person } from './lodge';

const TAKINGS = 'report:custom.takings';
const SHARED = 'report:dashboard.week';
const period = { from: '2026-01-01', to: '2026-12-31' };
let lodge: Lodge;
let desk: Person;
let books: Person;

const report = (name: string, more: Partial<ReportProps> = {}): ReportProps => ({
  name,
  period: 'none',
  datasets: { rooms: { kind: 'groups', object: ROOM, measures: [{ id: 'n', label: 'Rooms', op: 'count' }] } },
  elements: [{ id: 'n', kind: 'kpi', title: name, dataset: 'rooms' }],
  ...more,
});
beforeAll(async () => {
  lodge = await openLodge();
  const reads = { objects: { '*': { read: 'all' } } };
  desk = await lodge.staff('Desk', { ...reads, capabilities: ['manageViews'] });
  books = await lodge.staff('Books', reads);
  await lodge.add(ROOM, { name: 'Fig', code: 'F1' });
  await lodge.apply(
    define(TAKINGS, 'report', { ...report('Takings', { roles: ['role_books'] }) }),
    define('report:custom.rooms', 'report', { ...report('Rooms') }),
    define(SHARED, 'report', { ...report('Week', { kind: 'dashboard', datasets: {}, elements: [] }) }),
  );
}, 120_000);
afterAll(() => lodge.close());

const names = async (who?: Person): Promise<string[]> =>
  (await lodge.run<{ name: string }[]>('reports.list', {}, who)).map((r) => r.name).sort();

it('is found and run by its roles and by whoever builds the workspace, and by nobody else', async () => {
  expect(await names(books)).toEqual(['Rooms', 'Takings', 'Week']);
  expect(await names()).toEqual(['Rooms', 'Takings', 'Week']);
  expect(await names(desk)).toEqual(['Rooms', 'Week']);
  expect(await lodge.refusal('reports.run', { report: TAKINGS, ...period }, books)).toBe('OK');
  expect(await lodge.refusal('reports.run', { report: TAKINGS, ...period }, desk)).toBe('NOT_FOUND');
  const { components } = await lodge.run<{ components: { id: string }[] }>('metadata.resolved', {}, desk);
  expect(components.map((c) => c.id)).toContain('report:custom.rooms');
  expect(components.map((c) => c.id)).not.toContain(TAKINGS);
});

it('is not opened by saving over it or pinning from it', async () => {
  const { version: expectedVersion } = await lodge.run<{ version: number }>('metadata.resolved');
  const open = { id: TAKINGS, props: report('Takings'), expectedVersion };
  expect(await lodge.refusal('reports.save', open, desk)).toBe('NOT_FOUND');
  const mine = { report: TAKINGS, block: 'n', to: { name: 'Mine' } };
  expect(await lodge.refusal('dashboards.pin', mine, desk)).toBe('NOT_FOUND');
  expect(await lodge.refusal('dashboards.pin', mine, books)).toBe('OK');
});

it('stays closed on a shared dashboard, which says that something is left out', async () => {
  for (const from of [TAKINGS, 'report:custom.rooms']) await lodge.run('dashboards.pin', { report: from, block: 'n', to: { id: SHARED } });
  type Run = { blocks: { title: string }[]; withheld?: boolean };
  const run = (who?: Person) => lodge.run<Run>('dashboards.run', { id: SHARED, ...period }, who);
  expect(await run(books)).toMatchObject({ blocks: [{ title: 'Takings' }, { title: 'Rooms' }] });
  const seen = await run(desk);
  expect(seen.blocks.map((b) => b.title)).toEqual(['Rooms']);
  expect(seen.withheld).toBe(true);
});
