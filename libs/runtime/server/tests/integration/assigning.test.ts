/** Records assigned to people: whoever is chosen works on them as if they had made them, and nobody else does. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { define, field, object, openLodge, type Lodge, type Person } from './lodge';

const JOB = 'custom.job';
let lodge: Lodge;
let clean: Person;
let fix: Person;
const own = { read: 'own', update: 'own' };
const jobs = async (who: Person, input: Record<string, unknown> = {}): Promise<unknown[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: JOB, ...input }, who)).records.map((r) => r.values['title']);
const assign = async (job: RecordJson, who: Person | null, by?: Person): Promise<RecordJson> => {
  const now = await lodge.run<RecordJson>('records.get', { object: JOB, id: job.id });
  return lodge.run('records.update', { object: JOB, id: job.id, version: now.version, values: { doer: who?.id ?? null } }, by);
};

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(JOB, 'Job', 'Jobs', 'title'),
    field(JOB, 'title', 'text', 'Job'),
    field(JOB, 'doer', 'person', 'Done by', { assigns: true }),
    field(JOB, 'checker', 'person', 'Checked by'),
    field(JOB, 'cost', 'integer', 'Cost'),
  );
  clean = await lodge.staff('Cleaner', { objects: { [JOB]: own } });
  fix = await lodge.staff('Fixer', { objects: { [JOB]: { ...own, delete: 'own' } } });
}, 120_000);
afterAll(() => lodge.close());

describe('a person field that assigns', () => {
  it('lets the one chosen see and change the record, and nobody else', async () => {
    const room = await lodge.add(JOB, { title: 'Clean Fig', doer: clean.id });
    await lodge.add(JOB, { title: 'Nobody’s' });
    expect(await jobs(clean)).toEqual(['Clean Fig']);
    expect(await jobs(fix)).toEqual([]);
    expect(await lodge.refusal('records.get', { object: JOB, id: room.id }, fix)).toBe('NOT_FOUND');
    await lodge.run('records.update', { object: JOB, id: room.id, version: 1, values: { cost: 200 } }, clean);
    expect(await lodge.refusal('records.delete', { object: JOB, id: room.id, version: 2 }, clean)).toBe('FORBIDDEN');
  });

  it('follows when it is given to someone else', async () => {
    const tap = await lodge.add(JOB, { title: 'Fix the tap', doer: clean.id });
    await assign(tap, fix);
    expect(await jobs(clean)).not.toContain('Fix the tap');
    expect(await jobs(fix)).toEqual(['Fix the tap']);
    const now = await lodge.run<RecordJson>('records.get', { object: JOB, id: tap.id }, fix);
    expect(now.assignedTo).toEqual([fix.id]);
    await lodge.run('records.delete', { object: JOB, id: tap.id, version: now.version }, fix);
  });

  it('gives nothing when the field only names someone', async () => {
    const pool = await lodge.add(JOB, { title: 'Test the pool', checker: fix.id });
    expect(await jobs(fix)).toEqual([]);
    expect(await lodge.refusal('records.get', { object: JOB, id: pool.id }, fix)).toBe('NOT_FOUND');
  });

  it('holds in search, counts, links and reports too', async () => {
    await lodge.add(JOB, { title: 'Sweep the terrace', doer: clean.id, cost: 150 });
    const found = async (who: Person): Promise<number> =>
      (await lodge.run<{ hits: unknown[] }>('records.search', { query: 'terrace' }, who)).hits.length;
    expect([await found(clean), await found(fix)]).toEqual([1, 0]);
    const count = (who: Person): Promise<{ total: number }> => lodge.run('records.count', { object: JOB }, who);
    expect((await count(clean)).total).toBe((await jobs(clean)).length);
    const groups = await lodge.run<{ groups: { value: string | null; count: number }[] }>('records.count', {
      object: JOB,
      groupBy: 'doer',
    });
    expect(groups.groups.find((g) => g.value === clean.id)?.count).toBe(2);
  });
});

describe('a filter on a person', () => {
  it('means whoever asks when it says me', async () => {
    const mine = { filter: [{ field: 'doer', op: 'eq', value: '@me' }] };
    expect(await jobs(clean, mine)).toEqual(await jobs(clean));
    expect(await jobs(lodge.owner, mine)).toEqual([]);
    expect(await jobs(lodge.owner, { filter: [{ field: 'doer', op: 'in', value: ['@me', clean.id] }] })).toHaveLength(2);
  });
});

describe('who can be chosen', () => {
  it('is someone of the workspace, also in an import, by name or email', async () => {
    const stranger = await lodge.p.identity.signUp({
      email: 'stranger@lodge.test',
      password: 'a long and memorable passphrase',
      displayName: 'Stranger',
      workspaceName: 'Elsewhere',
    });
    expect(await lodge.refusal('records.create', { object: JOB, values: { title: 'X', doer: stranger.session.user.id } })).toBe(
      'VALIDATION_FAILED',
    );
    expect(await lodge.refusal('records.create', { object: JOB, values: { title: 'X', doer: 'Cleaner' } })).toBe('VALIDATION_FAILED');
    const load = (doer: string): Promise<{ ok: boolean; errors: { message: string }[] }> =>
      lodge.run('records.import', { object: JOB, rows: [{ title: 'Imported', doer }] });
    expect(await load('cleaner')).toMatchObject({ ok: true });
    expect(await load('FIXER@lodge.test')).toMatchObject({ ok: true });
    expect((await load('Stranger')).errors[0]?.message).toBe('Done by: no person called "Stranger"');
  });

  it('stays on the record after they leave, and can be replaced', async () => {
    const leaver = await lodge.staff('Leaver', { objects: { [JOB]: own } });
    const job = await lodge.add(JOB, { title: 'Paint', doer: leaver.id });
    await lodge.run('members.remove', { userId: leaver.id });
    await lodge.run('records.update', { object: JOB, id: job.id, version: 1, values: { title: 'Paint the gate' } });
    const now = await assign(job, clean);
    expect(now.values['doer']).toBe(clean.id);
  });
});

describe('a workflow', () => {
  it('can assign the record it started for', async () => {
    await lodge.apply(
      define('workflow:custom.giveIt', 'workflow', {
        name: 'Give repairs to the fixer',
        trigger: { type: 'recordEvent', object: JOB, event: 'created', condition: 'record.title = "Repair"' },
        steps: [{ id: 'give', type: 'recordUpdate', object: JOB, record: { $formula: 'record.id' }, values: { doer: fix.id } }],
      }),
    );
    await lodge.add(JOB, { title: 'Repair' });
    await lodge.p.events.relay();
    await lodge.p.workflows.tick();
    expect(await jobs(fix)).toContain('Repair');
  });
});
