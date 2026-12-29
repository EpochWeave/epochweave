/** What people send from an interface (ADR 0051), saved by the platform on its own reading of prices, rules and stock. */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { generateSigningKey, packInterface, signPackage } from '@ew/runtime/module-host';
import { createPlatform, type Platform } from '../../src';

const key = generateSigningKey();
let t: TestDatabase;
let p: Platform;
let ws: { id: string; owner: string };

const as = <T>(user: string, name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: user };
  return p.bus.execute({ tenantId: ws.id, actor, access: p.access.for(ws.id, actor) }, name, input) as Promise<T>;
};
const run = <T>(name: string, input: unknown = {}): Promise<T> => as<T>(ws.owner, name, input);
const all = async (object: string): Promise<RecordJson[]> =>
  (await run<{ records: RecordJson[] }>('records.list', { object, limit: 500 })).records;
const define = (type: string, id: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id: `${type}:${id}`, type, props },
});
const object = (name: string, fields: Record<string, Record<string, unknown>>) => [
  define('object', `custom.${name}`, { key: `custom.${name}`, labelSingular: name, labelPlural: `${name}s` }),
  ...Object.entries(fields).map(([k, f]) => define('field', `custom.${name}.${k}`, { object: `custom.${name}`, key: k, label: k, ...f })),
];
const said = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'saved',
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );

const till = {
  key: 'acme.till',
  name: 'Till',
  version: '1.0.0',
  summary: 'Sells things',
  one: 'item',
  needs: {
    name: { label: 'Name', type: 'text' },
    price: { label: 'Price', type: 'money' },
    stock: { label: 'Left', type: 'number', counts: true },
  },
  options: { pays: { label: 'Ways to pay', kind: 'list', start: 'Cash, Card' } },
  sends: {
    label: 'A sale',
    order: { price: 'price' },
    fields: {
      total: { label: 'Total', type: 'total' },
      paid: { label: 'Paid by', type: 'choice', from: 'pays' },
      items: { label: 'Items', type: 'items' },
    },
  },
  rules: { when: { added: 'an item is added', total: 'the total is worked out', sent: 'payment is taken' } },
};
const visits = {
  key: 'acme.visits',
  name: 'Visits',
  version: '1.0.0',
  summary: 'Books a time',
  one: 'item',
  needs: { name: { label: 'Name', type: 'text' } },
  sends: {
    label: 'A visit',
    fields: {
      place: { label: 'Place', type: 'row' },
      person: { label: 'Who', type: 'text' },
      day: { label: 'Day', type: 'date' },
      time: { label: 'Time', type: 'time' },
    },
    once: ['place', 'day', 'time'],
  },
  rules: { when: { shown: 'one is shown', sent: 'someone books' } },
};

/** Put an approved interface in the registry, as a review would. */
async function approved(manifest: { key: string; version: string }): Promise<void> {
  const pkg = signPackage(packInterface(manifest, { script: '1', styles: '' }), 'registry', key.privateKey);
  const q = t.owner;
  const publisher = (await q.query<{ id: string }>(`SELECT id FROM ew.registry_publishers LIMIT 1`)).rows[0]?.id;
  await q.query('INSERT INTO ew.registry_interfaces (key, publisher_id) VALUES ($1, $2)', [manifest.key, publisher]);
  await q.query(
    `INSERT INTO ew.registry_interface_versions (key, version, digest, package, status, uploaded_by_user, uploaded_at)
     VALUES ($1, $2, $3, $4, 'approved', $5, now())`,
    [manifest.key, manifest.version, pkg.digest, JSON.stringify(pkg), ws.owner],
  );
}

const sell = (lines: { id: string; quantity: number }[], more: Record<string, unknown> = {}) =>
  run<{ id: string; total: number }>('interfaces.send', {
    screen: 'screen:custom.till',
    id: randomUUID(),
    values: { paid: 'Cash' },
    lines,
    ...more,
  });
const item = async (name: string, price: string, stock: number): Promise<string> =>
  (await run<RecordJson>('records.create', { object: 'custom.item', values: { name, price: { amount: price, currency: 'KES' }, stock } }))
    .id;
const left = async (id: string): Promise<number> =>
  Number((await run<RecordJson>('records.get', { object: 'custom.item', id })).values['stock']);

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.consoleUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    registrySigningKey: key.privateKey,
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-send-${randomBytes(6).toString('hex')}`,
    },
  });
  const s = await p.identity.signUp({
    email: 'o@send.test',
    password: 'a long and memorable passphrase',
    displayName: 'Owner',
    workspaceName: 'Shop',
  });
  await p.access.settle();
  ws = { id: s.tenantId, owner: s.session.user.id };
  const staff = await p.staff.createFirstOwner({ email: 's@send.test', name: 'S' });
  await t.owner.query('INSERT INTO ew.registry_publishers (id, name, created_by) VALUES ($1, $2, $3)', [
    randomUUID(),
    'Acme',
    staff.staff.id,
  ]);
  await approved(till);
  await approved(visits);
  const ops = [
    ...object('item', {
      name: { type: 'text' },
      price: { type: 'money', currency: 'KES' },
      stock: { type: 'integer' },
      state: {
        type: 'select',
        options: [
          { id: 'open', label: 'Open' },
          { id: 'booked', label: 'Booked' },
        ],
      },
    }),
    ...object('sale', {
      summary: { type: 'text' },
      total: { type: 'money', currency: 'KES' },
      paid: {
        type: 'select',
        options: [
          { id: 'c', label: 'Cash' },
          { id: 'd', label: 'Card' },
        ],
      },
    }),
    ...object('line', {
      sale: { type: 'relation', target: 'custom.sale' },
      item: { type: 'relation', target: 'custom.item' },
      quantity: { type: 'integer' },
      amount: { type: 'money', currency: 'KES' },
    }),
    ...object('visit', {
      who: { type: 'text' },
      item: { type: 'relation', target: 'custom.item' },
      day: { type: 'date' },
      at: { type: 'text' },
    }),
  ];
  const { version } = await run<{ version: number }>('metadata.resolved');
  await run('metadata.apply', { expectedVersion: version, changeSet: { title: 'Shop', source: 'user', ops } });
  await run('screens.save', {
    id: 'screen:custom.till',
    expectedVersion: version + 1,
    props: {
      name: 'Till',
      elements: [],
      interface: {
        key: till.key,
        version: till.version,
        object: 'custom.item',
        fields: { name: { field: 'name' }, price: { field: 'price' }, stock: { field: 'stock' } },
        saves: {
          object: 'custom.sale',
          fields: { total: 'total', paid: 'paid', items: 'summary' },
          lines: { object: 'custom.line', parent: 'sale', fields: { item: 'item', quantity: 'quantity', amount: 'amount' } },
        },
        rules: [
          { id: 'a', on: 'added', if: { field: 'stock', op: 'less', value: '1' }, do: 'stop', with: 'None left' },
          { id: 'b', on: 'total', if: { field: '~quantity', op: 'min', value: '6' }, do: 'off', with: '10' },
          { id: 'c', on: 'sent', do: 'reduce', field: 'stock' },
        ],
      },
    },
  });
  await run('screens.save', {
    id: 'screen:custom.visits',
    expectedVersion: version + 2,
    props: {
      name: 'Visits',
      elements: [],
      interface: {
        key: visits.key,
        version: visits.version,
        object: 'custom.item',
        fields: { name: { field: 'name' } },
        saves: { object: 'custom.visit', fields: { place: 'item', person: 'who', day: 'day', time: 'at' } },
        rules: [
          { id: 'a', on: 'shown', if: { field: 'name', op: 'is', value: 'Hidden' }, do: 'hide' },
          { id: 'b', on: 'sent', do: 'set', field: 'state', with: 'booked' },
        ],
      },
    },
  });
}, 120_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('an order', () => {
  it('is saved with its lines, the total worked out here, and what was sold taken off', async () => {
    const bun = await item('Bun', '100.00', 10);
    const loaf = await item('Loaf', '250.50', 3);
    const sent = await sell(
      [
        { id: bun, quantity: 6 },
        { id: loaf, quantity: 2 },
      ],
      { total: 1041 },
    );
    expect(sent.total).toBe(1041);
    const sale = await run<RecordJson>('records.get', { object: 'custom.sale', id: sent.id });
    expect(sale.values).toMatchObject({ summary: '6 Bun, 2 Loaf', paid: 'c', total: { currency: 'KES' } });
    expect(Number((sale.values['total'] as { amount: string }).amount)).toBe(1041);
    const lines = (await all('custom.line')).filter((l) => l.values['sale'] === sent.id);
    expect(
      lines.map((l) => [l.values['item'], Number(l.values['quantity']), Number((l.values['amount'] as { amount: string }).amount)]).sort(),
    ).toEqual(
      [
        [bun, 6, 600],
        [loaf, 2, 501],
      ].sort(),
    );
    expect([await left(bun), await left(loaf)]).toEqual([4, 1]);
  });

  it('is refused whole when anything in it cannot be sold', async () => {
    const tea = await item('Tea', '50.00', 5);
    const last = await item('Last one', '80.00', 1);
    const before = (await all('custom.sale')).length;
    expect(
      await said(
        sell([
          { id: tea, quantity: 2 },
          { id: last, quantity: 2 },
        ]),
      ),
    ).toBe('Last one: None left');
    expect(await said(sell([{ id: tea, quantity: 1 }], { total: 1 }))).toMatch(/price or a rule changed/);
    expect(await said(sell([{ id: tea, quantity: 1 }], { values: { paid: 'Cheque' } }))).toMatch(/not a choice for paid by/);
    expect(await said(sell([{ id: tea, quantity: 1 }], { values: { paid: 'Cash', total: '1' } }))).toMatch(/does not send "total"/);
    expect(
      await said(
        sell([
          { id: tea, quantity: 1 },
          { id: tea, quantity: 1 },
        ]),
      ),
    ).toMatch(/twice/);
    expect(await said(sell([]))).toMatch(/nothing in the order/);
    expect([await left(tea), await left(last), (await all('custom.sale')).length]).toEqual([5, 1, before]);
  });

  it('never sells the same last one at two tills', async () => {
    const cake = await item('Cake', '900.00', 5);
    const out = await Promise.all(Array.from({ length: 4 }, () => said(sell([{ id: cake, quantity: 2 }]))));
    expect(out.filter((x) => x === 'saved')).toHaveLength(2);
    expect(await left(cake)).toBe(1);
  });

  it('is saved once when it is sent again', async () => {
    const pie = await item('Pie', '300.00', 9);
    const id = randomUUID();
    await sell([{ id: pie, quantity: 1 }], { id });
    expect(await said(sell([{ id: pie, quantity: 1 }], { id }))).not.toBe('saved');
    expect(await left(pie)).toBe(8);
  });
});

describe('a booking', () => {
  const book = (place: string, time: string) =>
    run('interfaces.send', {
      screen: 'screen:custom.visits',
      id: randomUUID(),
      values: { place, person: 'Amina', day: '2027-01-04', time },
    });

  it('takes a time once, also when two people ask at the same moment, and changes the record', async () => {
    const flat = await item('Flat', '1.00', 1);
    const other = await item('Other flat', '1.00', 1);
    const out = await Promise.all([said(book(flat, '9:00')), said(book(flat, '9:00')), said(book(flat, '9:00'))]);
    expect(out.filter((x) => x === 'saved')).toHaveLength(1);
    expect(out.filter((x) => x.includes('just took'))).toHaveLength(2);
    expect([await said(book(flat, '10:00')), await said(book(other, '9:00'))]).toEqual(['saved', 'saved']);
    expect((await run<RecordJson>('records.get', { object: 'custom.item', id: flat })).values['state']).toBe('booked');
  });

  it('is refused for what the screen hides, and for someone who may not see the records', async () => {
    const hidden = await item('Hidden', '1.00', 1);
    expect(await said(book(hidden, '9:00'))).toMatch(/not on offer/);
    const stranger = await p.identity.signUp({
      email: 'x@send.test',
      password: 'a long and memorable passphrase',
      displayName: 'X',
      workspaceName: 'Other',
    });
    const open = await item('Open flat', '1.00', 1);
    const values = { place: open, person: 'X', day: '2027-01-05', time: '9:00' };
    expect(
      await said(as(stranger.session.user.id, 'interfaces.send', { screen: 'screen:custom.visits', id: randomUUID(), values })),
    ).not.toBe('saved');
  });
});

describe('a public booking page', () => {
  const day = '2099-01-04';
  const visit = (place: string, time: string) => ({ id: randomUUID(), values: { place, person: 'Visitor', day, time }, lines: [] });
  let address: string;
  beforeAll(async () => {
    // This file runs as the console's login, to fill the registry; addresses are looked up with the API's.
    await t.owner.query('GRANT SELECT ON ew.public_pages TO ew_console');
    const { url } = await run<{ url: string }>('publicPages.publish', { screen: 'screen:custom.visits' });
    address = url.slice(url.lastIndexOf('/') + 1);
  });

  it('shows what the screen matches, not the records, nor who booked', async () => {
    const flat = await item('Garden flat', '77123.00', 1);
    await item('Hidden', '1.00', 1);
    await p.publicPages.send(address, visit(flat, '9:00'));
    const page = await p.publicPages.open(address);
    if (page.kind !== 'interface') throw new Error('not an interface');
    expect(page.content.rows.find((r) => r.id === flat)).toEqual({
      id: flat,
      cells: { name: 'Garden flat' },
      extra: {},
      labels: [],
      facts: {},
    });
    expect(page.content.rows.some((r) => r.cells['name'] === 'Hidden')).toBe(false);
    expect(page.content.taken).toContainEqual({ place: flat, day, time: '9:00' });
    expect(page.content.rules).toEqual([]);
    const text = JSON.stringify(page);
    for (const secret of ['77123', 'Visitor', 'Amina', 'booked', ws.id, ws.owner]) expect(text).not.toContain(secret);
  });

  it('takes a time once, by the rules of the screen, and changes only what they change', async () => {
    const flat = await item('Lake flat', '1.00', 1);
    const both = await Promise.all([
      said(p.publicPages.send(address, visit(flat, '10:00'))),
      said(p.publicPages.send(address, visit(flat, '10:00'))),
    ]);
    expect(both.filter((x) => x === 'saved')).toHaveLength(1);
    expect((await run<RecordJson>('records.get', { object: 'custom.item', id: flat })).values).toMatchObject({
      state: 'booked',
      stock: '1',
    });
    const same = visit(flat, '11:00');
    expect([await said(p.publicPages.send(address, same)), await said(p.publicPages.send(address, same))]).not.toContain(
      'This page is not open',
    );
    expect((await all('custom.visit')).filter((v) => v.values['item'] === flat && v.values['at'] === '11:00')).toHaveLength(1);
  });

  it('refuses what is hidden or not a form, and shows no picture of what it does not show', async () => {
    const hidden = (await all('custom.item')).find((r) => r.values['name'] === 'Hidden')?.id ?? '';
    expect(await said(p.publicPages.send(address, visit(hidden, '9:00')))).toMatch(/not on offer/);
    expect(await said(p.publicPages.submit(address, randomUUID(), { name: 'x' }))).toBe('This page is not open');
    expect(await p.publicPages.pictures(address, [hidden])).toEqual({});
  });
});
