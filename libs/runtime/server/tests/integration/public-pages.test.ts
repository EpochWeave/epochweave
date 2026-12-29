/** Pages without sign-in: what a visitor gets, what they may send, and all that stays closed. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RecordJson } from '@ew/platform/data';
import { publicActor } from '@ew/shared/contracts';
import { BOOKING, define, field, GUEST, object, openLodge, type Lodge, type Person } from './lodge';

const ENQUIRY = 'custom.enquiry';
const SCREEN = 'screen:custom.enquire';
let lodge: Lodge;
let manager: Person;
let desk: Person;
let address: string;

const form = {
  object: ENQUIRY,
  intro: 'Tell us when.',
  fields: [{ field: 'name', label: 'Your name' }, { field: 'email', required: true }, { field: 'guests' }, { field: 'wants' }],
  preset: { source: 'website' },
  thanks: 'We will write today.',
};
const screen = (f: Record<string, unknown> = form) => define(SCREEN, 'screen', { name: 'Ask about a stay', elements: [], form: f });
const publish = async (who?: Person): Promise<string> => {
  const { url } = await lodge.run<{ url: string }>('publicPages.publish', { screen: SCREEN }, who);
  return url.slice(url.lastIndexOf('/') + 1);
};
const pages = () => lodge.p.publicPages;
const refusal = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'OK',
    (e: unknown) => (e instanceof Error && 'code' in e ? `${String(e.code)}: ${e.message}` : String(e)),
  );
const enquiries = async (): Promise<RecordJson[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: ENQUIRY })).records;

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(ENQUIRY, 'Enquiry', 'Enquiries', 'name'),
    field(ENQUIRY, 'name', 'text', 'Name', { required: true }),
    field(ENQUIRY, 'email', 'email', 'Email'),
    field(ENQUIRY, 'guests', 'integer', 'Guests'),
    field(ENQUIRY, 'wants', 'multiSelect', 'Interested in', { options: [{ id: 'walks', label: 'Walks' }] }),
    field(ENQUIRY, 'source', 'select', 'Came from', { options: [{ id: 'website', label: 'Website' }] }),
    field(ENQUIRY, 'guest', 'relation', 'Guest', { target: GUEST }),
    field(ENQUIRY, 'notes', 'longText', 'Notes'),
    screen(),
  );
  const everything = { read: 'all', create: true, update: 'all', delete: 'all' };
  manager = await lodge.staff('Manager', { capabilities: ['manageMetadata', 'manageViews'], objects: { '*': everything } });
  desk = await lodge.staff('Desk', { capabilities: ['manageMetadata'], objects: { [ENQUIRY]: { read: 'all' } } });
  await lodge.add(GUEST, { name: 'Private Person' });
  await lodge.add(ENQUIRY, { name: 'Earlier Person', notes: 'private' });
  address = await publish(manager);
}, 120_000);
afterAll(() => lodge.close());

describe('a published form', () => {
  it('gives a visitor its questions and nothing else of the workspace', async () => {
    const page = await pages().open(address);
    expect(page).toMatchObject({
      kind: 'form',
      name: 'Ask about a stay',
      client: { name: 'Lodge' },
      form: {
        intro: 'Tell us when.',
        thanks: 'We will write today.',
        fields: [
          { key: 'name', label: 'Your name', required: true },
          { key: 'email', required: true },
          { key: 'guests', type: 'integer', required: false },
          { key: 'wants', options: [{ id: 'walks', label: 'Walks' }] },
        ],
      },
    });
    const all = JSON.stringify(page);
    for (const secret of ['Person', 'private', 'Notes', 'website', manager.id, lodge.ws]) expect(all).not.toContain(secret);
  });

  it('makes one record of the answers, with what the form sets, by a page and not a person', async () => {
    const id = randomUUID();
    const values = { name: 'Amina', email: 'amina@example.com', guests: 2, wants: ['walks'] };
    expect(await pages().submit(address, id, values)).toEqual({ sent: true });
    // Pressed twice: it is kept once.
    expect(await pages().submit(address, id, values)).toEqual({ sent: true });
    const made = (await enquiries()).filter((r) => r.values['name'] === 'Amina');
    expect(made).toHaveLength(1);
    expect(made[0]?.values).toMatchObject({ source: 'website', email: 'amina@example.com', guests: '2' });
    expect(made[0]?.createdBy).toMatchObject({ type: 'agent', onBehalfOf: manager.id });
    expect(made[0]?.createdBy).toMatchObject({ id: expect.stringMatching(/^public:/) as string });
    expect(await lodge.run('publicPages.list')).toMatchObject([{ screen: SCREEN, received: 1, changed: false, publishedBy: 'Manager' }]);
  });

  it('takes no value it does not ask for, and none that is wrong', async () => {
    const send = (values: Record<string, unknown>) =>
      refusal(pages().submit(address, randomUUID(), { name: 'X', email: 'x@example.com', ...values }));
    const before = (await enquiries()).length;
    for (const extra of [{ notes: 'hi' }, { source: 'other' }, { guest: randomUUID() }, { id: 'x' }])
      expect(await send(extra)).toMatch(/^VALIDATION_FAILED: This form changed/);
    expect(await send({ email: '' })).toBe('VALIDATION_FAILED: Email: fill this in');
    expect(await send({ email: 'not an address' })).toMatch(/^VALIDATION_FAILED/);
    expect(await send({ guests: 'many' })).toMatch(/^VALIDATION_FAILED/);
    expect(await enquiries()).toHaveLength(before);
  });

  it('sets off workflows, and tells people it was a public page', async () => {
    const { version } = await lodge.run<{ version: number }>('metadata.resolved');
    expect(version).toBeGreaterThan(0);
    await lodge.apply(
      define('workflow:custom.answer', 'workflow', {
        name: 'Answer',
        enabled: true,
        trigger: { type: 'recordEvent', object: ENQUIRY, event: 'created' },
        steps: [
          { id: 'note', type: 'recordUpdate', object: ENQUIRY, record: { $formula: 'record.id' }, values: { notes: 'Answer by noon' } },
          { id: 'tell', type: 'notify', to: { roles: ['role_manager'] }, title: { $formula: '"New enquiry from " & record.name' } },
        ],
      }),
    );
    const id = randomUUID();
    await pages().submit(address, id, { name: 'Baraka', email: 'b@example.com' });
    for (let i = 0; i < 6; i++) {
      await lodge.p.events.relay();
      await lodge.p.workflows.tick();
    }
    expect((await lodge.run<RecordJson>('records.get', { object: ENQUIRY, id })).values['notes']).toBe('Answer by noon');
    const { items } = await lodge.run<{ items: { title: string }[] }>('notifications.list', {}, manager);
    expect(items.map((n) => n.title)).toContain('New enquiry from Baraka');
  });
});

describe('what stays closed', () => {
  it('a visitor has no rights outside the page, whatever they reach', async () => {
    const actor = publicActor(randomUUID(), manager.id);
    const ctx = { tenantId: lodge.ws, actor, access: lodge.p.access.for(lodge.ws, actor) };
    const refused = async (name: string, input: unknown): Promise<string> =>
      (await refusal(lodge.p.bus.execute(ctx, name, input))).split(':')[0] ?? '';
    expect(await refused('records.create', { object: ENQUIRY, values: { name: 'X' } })).toBe('FORBIDDEN');
    expect(await refused('metadata.apply', { expectedVersion: 1, changeSet: { title: 'x', source: 'user', ops: [] } })).toBe('FORBIDDEN');
    expect(await lodge.p.bus.execute(ctx, 'records.list', { object: GUEST })).toMatchObject({ records: [] });
  });

  it('a change to the screen, until someone who may publishes it', async () => {
    await lodge.apply(screen({ ...form, fields: [...form.fields, { field: 'notes' }] }));
    const asked = async (): Promise<string[]> => {
      const p = await pages().open(address);
      return p.kind === 'form' ? p.form.fields.map((f) => f.key) : [];
    };
    expect(await asked()).not.toContain('notes');
    expect(await lodge.run('publicPages.list')).toMatchObject([{ changed: true }]);
    expect(await publish(manager)).toBe(address);
    expect(await asked()).toContain('notes');
  });

  it('what the publisher may not do, and pages by others than people who set up', async () => {
    expect(await lodge.refusal('publicPages.publish', { screen: SCREEN }, desk)).toBe('FORBIDDEN');
    const clerk = await lodge.staff('Clerk', { objects: { '*': { read: 'all', create: true } } });
    expect(await lodge.refusal('publicPages.publish', { screen: SCREEN }, clerk)).toBe('FORBIDDEN');
    expect(await lodge.refusal('publicPages.close', { screen: SCREEN }, clerk)).toBe('FORBIDDEN');
  });

  it('forms that ask for links, or set what does not exist', async () => {
    const bad = async (f: Record<string, unknown>): Promise<string> => {
      const { version } = await lodge.run<{ version: number }>('metadata.resolved');
      return lodge.refusal('metadata.apply', { expectedVersion: version, changeSet: { title: 'x', source: 'user', ops: [screen(f)] } });
    };
    expect(await bad({ ...form, fields: [{ field: 'guest' }] })).toBe('VALIDATION_FAILED');
    expect(await bad({ ...form, fields: [{ field: 'nothing' }] })).toBe('VALIDATION_FAILED');
    expect(await bad({ ...form, preset: { source: 'moon' } })).toBe('VALIDATION_FAILED');
    expect(await bad({ ...form, object: BOOKING, preset: {}, fields: [{ field: 'stage' }] })).toBe('VALIDATION_FAILED');
  });

  it('the page, once its publisher leaves, and its address, once it is closed', async () => {
    await lodge.run('members.remove', { userId: manager.id });
    await lodge.p.access.settle();
    expect(await refusal(pages().open(address))).toBe('NOT_FOUND: This page is not open');
    expect(await refusal(pages().submit(address, randomUUID(), { name: 'X', email: 'x@example.com' }))).toBe(
      'NOT_FOUND: This page is not open',
    );
    expect(await publish()).toBe(address);
    expect(await pages().open(address)).toMatchObject({ kind: 'form' });
    expect(await lodge.run('publicPages.close', { screen: SCREEN })).toEqual({ closed: true });
    expect(await refusal(pages().open(address))).toBe('NOT_FOUND: This page is not open');
    expect(await publish()).not.toBe(address);
  });
});
