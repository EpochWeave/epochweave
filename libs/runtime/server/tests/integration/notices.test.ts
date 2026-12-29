/** Who is told what: records given, moved and shared, dates that are near, messages and failures of workflows. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { BOOKING, define, field, object, openLodge, type Lodge, type Person } from './lodge';

const JOB = 'custom.job';
const all = { read: 'all', create: true, update: 'all' };
let lodge: Lodge;
let desk: Person;
let clean: Person;
let blind: Person;
const mails: { to: string; subject: string; text: string }[] = [];

interface Notice {
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly link?: Record<string, unknown>;
}
/** Deliver what happened, then read a person's unread lines (newest first) and mark them read. */
async function news(who: Person): Promise<Notice[]> {
  for (let i = 0; i < 5; i++) {
    const r = await lodge.p.events.relay();
    expect(r.failed).toBe(0);
    await lodge.p.workflows.tick();
  }
  const { items } = await lodge.run<{ items: (Notice & { read: boolean })[] }>('notifications.list', {}, who);
  await lodge.run('notifications.read', {}, who);
  return items.filter((n) => !n.read);
}
const titles = async (who: Person): Promise<string[]> => (await news(who)).map((n) => n.title);
const mailed = (who: Person): string[] => mails.filter((m) => m.to === who.email).map((m) => m.subject);

beforeAll(async () => {
  lodge = await openLodge({
    mailer: {
      send: (m) => {
        mails.push(m);
        return Promise.resolve();
      },
    },
  });
  await lodge.apply(
    object(JOB, 'Job', 'Jobs', 'title'),
    field(JOB, 'title', 'text', 'Job'),
    field(JOB, 'doer', 'person', 'Done by', { assigns: true }),
    field(JOB, 'due', 'date', 'Due', { remind: 1 }),
    field(JOB, 'cost', 'integer', 'Cost'),
  );
  desk = await lodge.staff('Desk', { objects: { [BOOKING]: all, [JOB]: all } });
  clean = await lodge.staff('Cleaner', { objects: { [JOB]: { read: 'own', update: 'own' } } });
  blind = await lodge.staff('Guard', { objects: { [BOOKING]: { read: 'own' } } });
}, 120_000);
afterAll(() => lodge.close());
beforeEach(async () => {
  for (const p of [lodge.owner, desk, clean, blind]) await news(p);
  mails.length = 0;
});

describe('records given to someone', () => {
  it('tells them who gave it, and never the one who gave it', async () => {
    const job = await lodge.add(JOB, { title: 'Clean Fig', doer: clean.id }, desk);
    expect(await news(clean)).toMatchObject([
      { kind: 'assigned', title: 'Clean Fig is assigned to you', body: 'Job, from Desk', link: { object: JOB, record: job.id } },
    ]);
    expect(mailed(clean)).toEqual(['Clean Fig is assigned to you']);
    expect(mails[0]?.text).toContain(`/o/${JOB}/${job.id}`);
    expect(await titles(desk)).toEqual([]);
    await lodge.add(JOB, { title: 'My own', doer: desk.id }, desk);
    expect(await titles(desk)).toEqual([]);
  });

  it('says nothing when something else about it changes', async () => {
    const job = await lodge.add(JOB, { title: 'Sweep', doer: clean.id });
    await news(clean);
    await lodge.run('records.update', { object: JOB, id: job.id, version: 1, values: { cost: 5 } });
    expect(await titles(clean)).toEqual([]);
  });

  it('keeps many at once on one line with one email', async () => {
    for (let i = 0; i < 12; i++) await lodge.add(JOB, { title: `Room ${String(i)}`, doer: clean.id });
    expect(await news(clean)).toMatchObject([{ title: '12 jobs are assigned to you', link: { mine: true } }]);
    expect(mailed(clean)).toHaveLength(1);
  });

  it('does not name a record to someone who may not read it', async () => {
    await lodge.add(JOB, { title: 'Secret job', doer: blind.id });
    expect(await titles(blind)).toEqual([]);
    expect(mailed(blind)).toEqual([]);
  });
});

describe('records that move or are shared', () => {
  it('tells the maker where theirs is now, once for several moves', async () => {
    const b = await lodge.add(BOOKING, { reference: 'ML-1' }, desk);
    const go = async (event: string, who?: Person): Promise<void> => {
      const { version } = await lodge.run<RecordJson>('records.get', { object: BOOKING, id: b.id });
      await lodge.run('records.transition', { object: BOOKING, id: b.id, version, event }, who);
    };
    await go('confirm');
    await go('leave');
    expect(await news(desk)).toMatchObject([{ kind: 'moved', title: 'ML-1 is now Left', body: 'Booking, moved by Naliaka' }]);
    const own = await lodge.add(BOOKING, { reference: 'ML-2' }, desk);
    await lodge.run('records.transition', { object: BOOKING, id: own.id, version: 1, event: 'confirm' }, desk);
    expect(await titles(desk)).toEqual([]);
  });

  it('tells a person a record was shared with them', async () => {
    const b = await lodge.add(BOOKING, { reference: 'ML-3' });
    await lodge.run('records.share', { object: BOOKING, id: b.id, with: { type: 'user', id: blind.id }, level: 'viewer' });
    expect(await news(blind)).toMatchObject([{ kind: 'shared', title: 'ML-3 was shared with you', body: 'Booking, by Naliaka' }]);
  });
});

describe('what a person does not want', () => {
  it('is not shown or emailed, and email alone can be off', async () => {
    await lodge.run('me.setPreferences', { quiet: ['assigned'] }, clean);
    await lodge.add(JOB, { title: 'Quiet', doer: clean.id });
    expect(await titles(clean)).toEqual([]);
    await lodge.run('me.setPreferences', { quiet: [], notifyByEmail: false }, clean);
    await lodge.add(JOB, { title: 'Heard', doer: clean.id });
    expect(await titles(clean)).toEqual(['Heard is assigned to you']);
    expect(mailed(clean)).toEqual([]);
    await lodge.run('me.setPreferences', { notifyByEmail: true }, clean);
  });
});

describe('reminders', () => {
  it('come once in the morning, to whoever it is assigned to or its maker', async () => {
    await lodge.run('workspace.setTimeZone', { timeZone: 'Africa/Nairobi' });
    await lodge.add(JOB, { title: 'Fix the gate', doer: clean.id, due: '2026-12-31' });
    await lodge.add(JOB, { title: 'Order gas', due: '2026-12-31' }, desk);
    await lodge.add(JOB, { title: 'Later', due: '2027-01-05' }, desk);
    await news(clean);
    lodge.clock.set(new Date('2026-12-30T03:30:00Z'));
    await lodge.p.remind();
    expect(await titles(clean)).toEqual([]);
    lodge.clock.set(new Date('2026-12-30T04:10:00Z'));
    expect(await lodge.p.remind()).toBe(1);
    expect(await lodge.p.remind()).toBe(0);
    expect(await titles(clean)).toEqual(['Fix the gate: due is tomorrow']);
    expect(await titles(desk)).toEqual(['Order gas: due is tomorrow']);
  });
});

describe('workflows', () => {
  const trigger = { type: 'recordEvent', object: JOB, event: 'updated' };
  it('can notify roles and the person in a field', async () => {
    await lodge.apply(
      define('workflow:custom.tell', 'workflow', {
        name: 'Tell',
        enabled: true,
        trigger,
        steps: [
          {
            id: 'notify',
            type: 'notify',
            to: { roles: ['owner'], people: [{ $formula: 'record.doer' }] },
            title: { $formula: 'record.title' },
            text: 'It costs more now',
          },
        ],
      }),
    );
    const job = await lodge.add(JOB, { title: 'Paint', doer: clean.id });
    await news(clean);
    await lodge.run('records.update', { object: JOB, id: job.id, version: 1, values: { cost: 900 } }, desk);
    const line = { kind: 'message', title: 'Paint', body: 'It costs more now', link: { object: JOB, record: job.id } };
    expect(await news(clean)).toMatchObject([line]);
    expect(await news(lodge.owner)).toMatchObject([line]);
    expect(await titles(desk)).toEqual([]);
  });

  it('that stop with an error are told to whoever may change them, counted on one line', async () => {
    await lodge.apply(
      define('workflow:custom.tell', 'workflow', {
        name: 'Tell',
        enabled: true,
        trigger,
        steps: [{ id: 'stop', type: 'fail', message: 'No paint' }],
      }),
    );
    const job = await lodge.add(JOB, { title: 'Paint' });
    for (const v of [1, 2]) await lodge.run('records.update', { object: JOB, id: job.id, version: v, values: { cost: v } }, desk);
    expect(await news(lodge.owner)).toMatchObject([
      {
        kind: 'runFailed',
        title: 'Tell stopped with an error 2 times',
        body: 'Last: No paint',
        link: { workflow: 'workflow:custom.tell' },
      },
    ]);
    expect(await titles(desk)).toEqual([]);
  });
});
