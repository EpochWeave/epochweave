/** Branded documents (WP-48) end to end: layouts as data, what they print, who may make them, and email. */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, tenantSchema, type TestDatabase } from '@ew/platform/tenancy';
import type { PrintedDocument } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { readPdf } from '@ew/platform/documents/testing';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const NS = 'fixtureshowcase';
const KES = (amount: string) => ({ amount, currency: 'KES' });
type Props = Record<string, unknown>;
const define = (id: string, type: string, props: Props) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const object = (key: string, one: string, many: string) =>
  define(`object:custom.${key}`, 'object', { key: `custom.${key}`, labelSingular: one, labelPlural: many, titleField: 'name' });
const field = (of: string, key: string, type: string, label: string, more: Props = {}) =>
  define(`field:custom.${of}.${key}`, 'field', { object: `custom.${of}`, key, type, label, ...more });

let t: TestDatabase;
let p: Platform;
let smtp: SMTPServer;
const mails: string[] = [];
interface Person {
  readonly ws: string;
  readonly id: string;
}
const run = <T>(who: Person, name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: who.id };
  return p.bus.execute({ tenantId: who.ws, actor, access: p.access.for(who.ws, actor) }, name, input) as Promise<T>;
};
const failure = async (work: Promise<unknown>): Promise<DomainError> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (e instanceof DomainError) return e;
  throw new Error(`expected a refusal, got ${String(e)}`);
};
let people = 0;
async function owner(name: string): Promise<Person> {
  people += 1;
  const s = await p.identity.signUp({ email: `o${String(people)}@docs.test`, password: PASS, displayName: 'Owner', workspaceName: name });
  await p.access.settle();
  return { ws: s.tenantId, id: s.session.user.id };
}
async function member(of: Person, role: string): Promise<Person> {
  people += 1;
  const { token } = await run<{ token: string }>(of, 'members.invite', { email: `m${String(people)}@docs.test`, role });
  const s = await p.identity.joinByInvitation({ token, displayName: 'Member', password: PASS });
  await p.access.settle();
  return { ws: of.ws, id: s.session.user.id };
}
const version = async (who: Person): Promise<number> => (await run<{ version: number }>(who, 'metadata.resolved')).version;
const apply = async (who: Person, ...ops: unknown[]): Promise<unknown> =>
  run(who, 'metadata.apply', { expectedVersion: await version(who), changeSet: { title: 'Change', source: 'user', ops } });
const create = (who: Person, of: string, values: Props): Promise<RecordJson> => run(who, 'records.create', { object: of, values });
interface Made {
  readonly name: string;
  readonly base64: string;
}
const pages = (made: Made): Promise<string[][]> => readPdf(new Uint8Array(Buffer.from(made.base64, 'base64')));
const make = (who: Person, document: string, id: string): Promise<Made> =>
  run(who, 'documents.render', { document: `document:${document}`, id });

/** A quote of the showcase with these lines, for a customer with an accent in her name. */
async function quote(who: Person, lines: number, customer = 'Wanjikũ Žižek'): Promise<RecordJson> {
  const person = await create(who, `${NS}.person`, { name: customer, phone: '+254 711 000 000' });
  const made = await create(who, `${NS}.quote`, { number: 'Q-7/A', customer: person.id, issued: '2026-12-27', validUntil: '2027-01-10' });
  for (let i = 1; i <= lines; i += 1)
    await create(who, `${NS}.quoteLine`, { quote: made.id, description: `Tent ${String(i)}`, qty: 2, price: KES('1250.50') });
  return run(who, 'records.get', { object: `${NS}.quote`, id: made.id });
}
const showcase = { op: 'installModule', module: 'fixture-showcase', version: '1.0.0' };

beforeAll(async () => {
  smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData: (stream, _s, cb) => {
      let data = '';
      stream.on('data', (c: Buffer) => (data += c.toString()));
      stream.on('end', () => {
        mails.push(data);
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-docs-test-${randomBytes(6).toString('hex')}`,
    },
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    allowPrivateNetworks: true,
  });
}, 120_000);
afterAll(async () => {
  smtp.close();
  await p.close();
  await t.drop();
});

describe('what a document prints', () => {
  let who: Person;
  beforeAll(async () => {
    who = await owner('Sherehe Hire');
    await apply(who, showcase);
  });

  it('is the stored values, written as the workspace writes them, under its own name', async () => {
    await run(who, 'workspace.update', {
      business: { legalName: 'Sherehe Events Ltd', address: { line1: 'Ngong Road 14', city: 'Nairobi', country: 'KE' }, taxNumber: 'P051' },
      locale: { dateFormat: 'D MMM YYYY', numberFormat: '1.234,56' },
    });
    const q = await quote(who, 3);
    const made = await make(who, `${NS}.quote`, q.id);
    expect(made.name).toBe('Quote Q-7-A.pdf');
    const [page] = await pages(made);
    const text = page?.join('\n') ?? '';
    for (const line of [
      'Sherehe Events Ltd',
      'Ngong Road 14',
      'Nairobi, Kenya',
      'Tax number P051',
      'Q-7/A',
      'Wanjikũ Žižek',
      '+254 711 000 000',
      'Date 27 Dec 2026',
      'Valid until 10 Jan 2027',
      'Item Quantity Price Amount',
      'Tent 1 2 1.250,50 KES 2.501,00 KES',
      'Total 7.503,00 KES',
      'Half when you accept, the rest on delivery.',
      'Accepted by',
    ])
      expect(text).toContain(line);
    await run(who, 'workspace.update', { locale: { dateFormat: 'DD/MM/YYYY', numberFormat: '1,234.56' } });
  });

  it('adds nothing up and rounds nothing: a stored total that is wrong prints as stored', async () => {
    const q = await quote(who, 1);
    const table = (await p.workspace(who.ws)).models.get(`${NS}.quote`)?.table.table ?? '';
    await t.db.withTenant(who.ws, (c) => c.query(`UPDATE "${tenantSchema(who.ws)}"."${table}" SET total = 1.2345 WHERE id = $1`, [q.id]));
    expect((await pages(await make(who, `${NS}.quote`, q.id))).flat()).toContain('Total KES 1.2345');
  });

  it('goes on over pages, every line once', async () => {
    const q = await quote(who, 60);
    const all = await pages(await make(who, `${NS}.quote`, q.id));
    expect(all.length).toBeGreaterThan(1);
    for (const page of all.slice(0, 2)) expect(page).toContain('Item Quantity Price Amount');
    expect(all.flat().flatMap((l) => /^Tent (\d+) 2 /.exec(l)?.[1] ?? [])).toEqual(Array.from({ length: 60 }, (_, i) => String(i + 1)));
    expect(all.flat()).toContain('Total KES 150,060.00');
  });

  it('is offered in its stages only', async () => {
    const invoice = await create(who, `${NS}.invoice`, { number: 'INV-1', issued: '2026-12-27' });
    const refused = await failure(make(who, `${NS}.receipt`, invoice.id));
    expect(refused.message).toBe('"Receipt" can be made once the record is Paid');
  });

  it('follows links to who paid for what, signs, and lists nothing when it has no lines', async () => {
    await apply(
      who,
      object('client', 'Client', 'Clients'),
      field('client', 'name', 'text', 'Name'),
      field('client', 'phone', 'phone', 'Phone'),
      object('booking', 'Booking', 'Bookings'),
      field('booking', 'name', 'text', 'Number'),
      field('booking', 'client', 'relation', 'Client', { target: 'custom.client' }),
      object('payment', 'Payment', 'Payments'),
      field('payment', 'name', 'text', 'Number'),
      field('payment', 'booking', 'relation', 'Booking', { target: 'custom.booking' }),
      field('payment', 'amount', 'money', 'Amount', { currency: 'KES' }),
      field('payment', 'remark', 'longText', 'Remark'),
      define('document:custom.receipt', 'document', {
        name: 'Receipt',
        object: 'custom.payment',
        party: { field: 'booking.client', label: 'Received from', fields: ['phone'] },
        fields: [{ field: 'booking' }, { field: 'booking.client.phone', label: 'Reach' }],
        totals: [{ field: 'amount', label: 'Paid' }],
        notes: [{ field: 'remark' }],
        signatures: ['Received by', 'Paid by'],
      }),
    );
    const client = await create(who, 'custom.client', { name: 'Amina', phone: '+254 700 1' });
    const booking = await create(who, 'custom.booking', { name: 'B-1', client: client.id });
    const url = 'https://example.com/x.png';
    const paid = await create(who, 'custom.payment', { name: 'P-1', booking: booking.id, amount: KES('500'), remark: url });
    const [page] = await pages(await make(who, 'custom.receipt', paid.id));
    expect(page?.slice(page.indexOf('Received from'))).toEqual([
      'Received from',
      'Booking B-1',
      'Amina',
      'Reach +254 700 1',
      '+254 700 1',
      'Paid KES 500.00',
      url,
      'Received by Paid by',
    ]);
    // Without a booking there is nobody to name, and a deleted one names nobody.
    const loose = await create(who, 'custom.payment', { name: 'P-2', amount: KES('1') });
    expect((await pages(await make(who, 'custom.receipt', loose.id))).flat()).not.toContain('Received from');
  });
});

describe('a document of several tables', () => {
  it('lists each kind under its heading, leaves out one without rows, and hides none that the reader may not see', async () => {
    const who = await owner('Garage');
    const table = (key: string, ...columns: string[]) => ({
      object: `custom.${key}`,
      via: 'job',
      columns: columns.map((f) => ({ field: f })),
    });
    const kind = (key: string, one: string, many: string, parent: boolean) => [
      object(key, one, many),
      field(key, 'name', 'text', one),
      field(key, 'job', 'relation', 'Job', { target: 'custom.job', ...(parent ? { parent } : {}) }),
      field(key, 'price', 'money', 'Price', { currency: 'KES' }),
    ];
    const layout = {
      name: 'Bill',
      object: 'custom.job',
      lines: table('work', 'name', 'price'),
      moreLines: [{ ...table('part', 'name', 'price'), heading: 'Parts used' }, table('payment', 'price')],
    };
    await apply(
      who,
      object('job', 'Job', 'Jobs'),
      field('job', 'name', 'text', 'Number'),
      ...kind('work', 'Work', 'Work done', true),
      ...kind('part', 'Part', 'Parts', true),
      ...kind('payment', 'Payment', 'Payments', false),
      define('document:custom.bill', 'document', layout),
    );
    const job = await create(who, 'custom.job', { name: 'J-1' });
    const other = await create(who, 'custom.job', { name: 'J-2' });
    await create(who, 'custom.work', { name: 'Fit tyre', job: job.id, price: KES('300') });
    await create(who, 'custom.part', { name: 'Someone else’s', job: other.id, price: KES('1') });
    const lines = async (as: Person): Promise<string[]> => {
      const [page = []] = await pages(await make(as, 'custom.bill', job.id));
      return page.slice(page.findIndex((l) => l.includes('J-1')) + 1);
    };
    expect(await lines(who)).toEqual(['Work done', 'Work Price', 'Fit tyre KES 300.00']);
    await create(who, 'custom.part', { name: 'Tyre', job: job.id, price: KES('9000') });
    await create(who, 'custom.payment', { name: 'P-1', job: job.id, price: KES('500') });
    expect(await lines(who)).toEqual([
      'Work done',
      'Work Price',
      'Fit tyre KES 300.00',
      'Parts used',
      'Part Price',
      'Tyre KES 9,000.00',
      'Payments',
      'Price',
      'KES 500.00',
    ]);
    const all = { read: 'all' };
    const grants = {
      objects: { 'custom.job': all, 'custom.work': all, 'custom.part': all, 'custom.payment': { read: 'own', create: true } },
    };
    await run(who, 'roles.define', { role: { key: 'fitter', label: 'Fitter', grants } });
    expect((await failure(make(await member(who, 'fitter'), 'custom.bill', job.id))).message).toBe(
      'This document lists payments you may not read',
    );
    const wrong = { ...layout, moreLines: [{ ...table('part', 'weight') }] };
    expect((await failure(run(who, 'documents.page', { layout: wrong, id: job.id }))).message).toContain('has the column "weight"');
  });
});

describe('who may make one', () => {
  it('whoever may read all of it; never with a gap that is not said', async () => {
    const who = await owner('Rights');
    await apply(who, showcase);
    const q = await quote(who, 2);
    const viewer = await member(who, 'viewer');
    expect((await pages(await make(viewer, `${NS}.quote`, q.id))).flat()).toContain('Total KES 5,002.00');
    const role = async (key: string, objects: Props): Promise<Person> => {
      await run(who, 'roles.define', { role: { key, label: key, grants: { objects } } });
      return member(who, key);
    };
    const [Q, L, P] = [`${NS}.quote`, `${NS}.quoteLine`, `${NS}.person`];
    const read = (scope: string) => ({ read: scope });
    const blind = await role('blind', { [L]: read('all'), [P]: read('all') });
    expect((await failure(make(blind, Q, q.id))).message).toBe('This document names a quote you may not read');
    const noParty = await role('noparty', { [Q]: read('all'), [L]: read('all') });
    expect((await failure(make(noParty, Q, q.id))).message).toBe('This document names a person you may not read');
    const ownLines = await role('ownlines', { [Q]: read('all'), [L]: { read: 'own', create: true }, [P]: read('all') });
    expect((await failure(make(ownLines, Q, q.id))).message).toBe('This document lists quote lines you may not read');

    const other = await owner('Other');
    await apply(other, showcase);
    expect((await failure(make(other, Q, q.id))).code).toBe('NOT_FOUND');
    expect((await failure(make(who, 'custom.none', q.id))).code).toBe('NOT_FOUND');
    const layout = { name: 'X', object: Q };
    expect((await failure(run(viewer, 'documents.preview', { layout, id: q.id }))).code).toBe('FORBIDDEN');
    expect((await failure(run(viewer, 'documents.page', { layout, id: q.id }))).code).toBe('FORBIDDEN');
    await run(who, 'records.delete', { object: Q, id: q.id, version: q.version });
    expect((await failure(make(who, Q, q.id))).code).toBe('NOT_FOUND');
  });
});

describe('a layout', () => {
  it('names only what is there, keeps what it uses, can be tried first and rolled back', async () => {
    const who = await owner('Layouts');
    await apply(who, showcase);
    const good = { name: 'Offer', object: `${NS}.quote`, totals: [{ field: 'total' }] };
    const bad = {
      ...good,
      stages: ['nowhere'],
      party: { field: 'issued' },
      fields: [{ field: 'customer.shoeSize' }],
      lines: { object: `${NS}.invoiceLine`, via: 'invoice', columns: [{ field: 'qty' }] },
      totals: [{ field: 'number' }],
    };
    const q = await quote(who, 1);
    const tried = await failure(run(who, 'documents.preview', { layout: bad, id: q.id }));
    for (const part of [
      'the stage "nowhere"',
      'addressed to "issued", which is not a link',
      '"customer.shoeSize"',
      'does not link it',
      '"number", which is not an amount',
    ])
      expect(tried.message).toContain(part);
    const refused = await failure(apply(who, define('document:custom.offer', 'document', bad)));
    expect(JSON.stringify(refused.details)).toContain('The document \\"Offer\\" is offered in the stage');

    expect((await pages(await run(who, 'documents.preview', { layout: { ...good, stages: ['accepted'] }, id: q.id }))).flat()).toContain(
      'Total KES 2,501.00',
    );
    // The page beside the form says the same, and refuses the same.
    const page = await run<PrintedDocument>(who, 'documents.page', { layout: { ...good, stages: ['accepted'] }, id: q.id });
    expect(page).toMatchObject({
      heading: 'Offer',
      number: 'Q-7/A',
      totals: [{ label: 'Total', value: expect.stringMatching(/^KES\s2,501\.00$/) as string }],
    });
    expect((await failure(run(who, 'documents.page', { layout: bad, id: q.id }))).message).toBe(tried.message);
    const before = await version(who);
    await apply(who, define('document:custom.offer', 'document', good), field('x', 'y', 'text', 'Y'), object('x', 'X', 'Xs'));
    expect((await make(who, 'custom.offer', q.id)).name).toBe('Offer Q-7-A.pdf');
    await run(who, 'metadata.rollback', { toVersion: before, expectedVersion: await version(who), approveDestructive: true });
    expect((await failure(make(who, 'custom.offer', q.id))).code).toBe('NOT_FOUND');
  });

  it('stops a field it prints from being removed', async () => {
    const who = await owner('Removal');
    await apply(
      who,
      object('note', 'Note', 'Notes'),
      field('note', 'name', 'text', 'Name'),
      field('note', 'fee', 'money', 'Fee', { currency: 'KES' }),
      define('document:custom.note', 'document', { name: 'Note', object: 'custom.note', totals: [{ field: 'fee' }] }),
    );
    const refused = await failure(apply(who, { op: 'removeEntry', id: 'field:custom.note.fee' }));
    expect(JSON.stringify(refused.details)).toContain('has the total \\"fee\\", which custom.note does not have');
  });
});

describe('by email', () => {
  it('a workflow attaches it; one that cannot be made sends nothing', async () => {
    const who = await owner('Mail');
    const { port } = smtp.server.address() as AddressInfo;
    await run(who, 'connections.define', {
      connection: { key: 'mail', kind: 'smtp', name: 'Mail', config: { host: '127.0.0.1', port, from: 'hire@acme.test' } },
    });
    const send = (key: string, of: string, document: string) =>
      define(`workflow:custom.${key}`, 'workflow', {
        name: key,
        trigger: { type: 'manual', object: of },
        steps: [
          {
            id: 'mail',
            type: 'sendEmail',
            connection: 'mail',
            to: 'client@example.test',
            subject: 'Your quote',
            text: 'Attached.',
            attachments: [{ document, record: { $formula: 'record.id' } }],
          },
        ],
      });
    await apply(who, showcase);
    expect(JSON.stringify((await failure(apply(who, send('broken', `${NS}.quote`, 'document:custom.none')))).details)).toContain(
      'attaches',
    );
    await apply(who, send('quote', `${NS}.quote`, `document:${NS}.quote`), send('receipt', `${NS}.invoice`, `document:${NS}.receipt`));
    const finished = async (workflow: string, recordId: string): Promise<{ status: string; error?: { message: string } }> => {
      const { runId } = await run<{ runId: string }>(who, 'workflows.start', { workflow: `workflow:custom.${workflow}`, recordId });
      await p.workflows.tick();
      return run(who, 'workflows.run', { runId });
    };
    const q = await quote(who, 2);
    expect((await finished('quote', q.id)).status).toBe('completed');
    expect(mails).toHaveLength(1);
    const attached = /filename="?Quote Q-7-A\.pdf"?\r\n\r\n([A-Za-z0-9+/=\r\n]+)/.exec(mails[0] ?? '')?.[1] ?? '';
    const sent = await readPdf(new Uint8Array(Buffer.from(attached, 'base64')));
    expect(sent).toEqual(await pages(await make(who, `${NS}.quote`, q.id)));

    const unpaid = await create(who, `${NS}.invoice`, { number: 'INV-1', issued: '2026-12-27' });
    const run2 = await finished('receipt', unpaid.id);
    expect(run2.status).toBe('failed');
    expect(run2.error?.message).toContain('once the record is Paid');
    expect(mails).toHaveLength(1);
  });
});
