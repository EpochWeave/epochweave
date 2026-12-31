/**
 * Build with AI on the real platform with a scripted model: one description becomes records with calculated
 * fields, a document, a report and workflows, which then work as if someone had made them in the Builder.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BlueprintInput } from '@ew/composer/blueprint';
import { composerCommands } from '@ew/composer/interview';
import type { ProviderCall } from '@ew/platform/ai-gateway';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { FixedClock } from '@ew/shared/utils';

const clock = new FixedClock(new Date('2026-12-28T08:00:00Z'));
const kes = (amount: number) => `${String(amount)} KES`;

const shop: BlueprintInput = {
  summary: 'A hardware shop that sells on order.',
  objects: [
    {
      name: 'Customer',
      plural: 'Customers',
      fields: [
        { name: 'Name', type: 'text', required: true },
        { name: 'Phone', type: 'phone' },
      ],
    },
    {
      name: 'Item',
      plural: 'Items',
      fields: [
        { name: 'Name', type: 'text', required: true },
        { name: 'Price', type: 'money', currency: 'KES', required: true },
      ],
    },
    {
      name: 'Order',
      plural: 'Orders',
      fields: [
        { name: 'Number', type: 'text', required: true },
        { name: 'Customer', type: 'relation', linksTo: 'Customer', required: true },
        { name: 'Due date', type: 'date' },
        { name: 'Payment', type: 'select', options: ['Cash', 'On credit'] },
        { name: 'Discount', type: 'money', currency: 'KES' },
        {
          name: 'Total',
          type: 'money',
          currency: 'KES',
          required: true,
          calculated: { formula: '[Lines] - [Discount]', sums: [{ name: 'Lines', of: 'Order lines', field: 'Amount' }], emptyIsZero: true },
        },
        { name: 'Items sold', type: 'integer', calculated: { formula: '[Count]', sums: [{ name: 'Count', of: 'Order line' }] } },
        { name: 'Credit', type: 'boolean', calculated: { formula: '[Payment] = "On credit"' } },
      ],
      statusFlow: {
        name: 'Order stages',
        start: 'New',
        states: [{ name: 'New' }, { name: 'Confirmed' }, { name: 'Collected', final: true }],
        moves: [
          { name: 'Confirm', from: 'New', to: 'Confirmed' },
          { name: 'Hand over', from: 'Confirmed', to: 'Collected' },
        ],
      },
      rules: [
        {
          name: 'Something is ordered',
          move: 'Confirm',
          conditions: [{ field: 'Total', is: 'greater', value: 0 }],
          message: 'Add at least one item first',
        },
      ],
    },
    {
      name: 'Order line',
      plural: 'Order lines',
      fields: [
        { name: 'Order', type: 'relation', linksTo: 'Order', required: true, partOf: true },
        { name: 'Item', type: 'relation', linksTo: 'Item', required: true },
        { name: 'Quantity', type: 'integer', required: true },
        { name: 'Unit price', type: 'money', currency: 'KES', copiedFrom: 'Item.Price' },
        { name: 'Amount', type: 'money', currency: 'KES', calculated: { formula: '[Quantity] * [Unit price]' } },
      ],
    },
    {
      name: 'Call',
      plural: 'Calls',
      fields: [
        { name: 'About', type: 'text', required: true },
        { name: 'Order', type: 'relation', linksTo: 'Order' },
        { name: 'Customer', type: 'relation', linksTo: 'Customer' },
        { name: 'On', type: 'date' },
        { name: 'Worth', type: 'money', currency: 'KES' },
      ],
    },
  ],
  documents: [
    {
      name: 'Invoice',
      of: 'Order',
      stages: ['Confirmed', 'Collected'],
      to: 'Customer',
      toFields: ['Phone'],
      fields: ['Due date'],
      tables: [{ of: 'Order lines', columns: ['Item', 'Quantity', 'Unit price', 'Amount'] }],
      totals: ['Total'],
      notes: ['Pay at the counter.'],
    },
  ],
  reports: [
    {
      name: 'How the shop is doing',
      parts: [
        { title: 'Sold', of: 'Orders', show: 'number', measures: [{ is: 'sum', field: 'Total' }] },
        { title: 'By customer', of: 'Orders', show: 'bars', measures: [{ is: 'sum', field: 'Total' }], by: 'Customer' },
        { title: 'Due by month', of: 'Orders', show: 'line', by: 'Due date', every: 'month' },
        {
          title: 'Not collected',
          of: 'Orders',
          show: 'list',
          fields: ['Number', 'Customer', 'Total'],
          where: [{ field: 'Status', is: 'notEqual', value: 'Collected' }],
        },
        { title: 'Best sellers', of: 'Order lines', show: 'share', measures: [{ is: 'sum', field: 'Amount' }], by: 'Item' },
      ],
    },
  ],
  workflows: [
    {
      name: 'Tell the owner about big orders',
      when: { event: 'moved', object: 'Order', to: 'Confirmed' },
      only: [{ field: 'Total', is: 'greaterOrEqual', value: 5000 }],
      steps: [
        { do: 'notify', roles: ['Owner'], title: 'Big order {Number} for {Customer}', text: '{Total}, paid {Payment}' },
        {
          do: 'create',
          object: 'Call',
          values: { About: 'Thank {Customer.Name}', Order: '{this record}', Customer: '{Customer}', On: 'today', Worth: '{Total}' },
        },
      ],
    },
    {
      name: 'Remind about tomorrow',
      when: { event: 'schedule', object: 'Order', every: 'day', at: '08:00' },
      only: [
        { field: 'Due date', is: 'equal', daysFromToday: 1 },
        { field: 'Status', is: 'equal', value: 'Confirmed' },
      ],
      steps: [{ do: 'notify', roles: ['owner'], title: '{Number} is due tomorrow' }],
    },
  ],
  scenarios: [
    {
      name: 'An order adds up',
      steps: [
        { do: 'create', object: 'Customer', as: 'juma', values: { Name: 'Juma' } },
        { do: 'create', object: 'Item', as: 'cement', values: { Name: 'Cement', Price: 850 } },
        { do: 'create', object: 'Order', as: 'order1', values: { Number: 'A1', Customer: 'juma', Discount: kes(200) } },
        { do: 'cannotMove', record: 'order1', move: 'Confirm' },
        { do: 'create', object: 'Order line', as: 'line1', values: { Order: 'order1', Item: 'cement', Quantity: 10 } },
        { do: 'check', record: 'line1', field: 'Amount', equals: 8500 },
        { do: 'check', record: 'order1', field: 'Total', equals: 8300 },
        { do: 'check', record: 'order1', field: 'Items sold', equals: 1 },
        { do: 'update', record: 'line1', values: { Quantity: 20 } },
        { do: 'check', record: 'order1', field: 'Total', equals: 16800 },
        { do: 'move', record: 'order1', move: 'Confirm' },
      ],
    },
  ],
};
/** The same with a total that adds up a field that is not there. */
const flawed = JSON.parse(
  JSON.stringify(shop).replace('"of":"Order lines","field":"Amount"}', '"of":"Order lines","field":"Sum"}'),
) as BlueprintInput;

/** What the first example does not show. */
const more: NonNullable<BlueprintInput['scenarios']> = [
  {
    name: 'Nothing ordered',
    steps: [
      { do: 'create', object: 'Customer', as: 'asha', values: { Name: 'Asha' } },
      { do: 'create', object: 'Order', as: 'order2', values: { Number: 'A2', Customer: 'asha', Payment: 'On credit' } },
      { do: 'check', record: 'order2', field: 'Credit', equals: true },
      { do: 'cannotMove', record: 'order2', move: 'Confirm', because: 'Something is ordered' },
    ],
  },
];

let t: TestDatabase;
let p: Platform;
let ctx: CommandContext;
const answers: unknown[] = [];
const calls: ProviderCall[] = [];
const run = async <T>(name: string, input: unknown): Promise<T> => (await p.bus.execute(ctx, name, input)) as T;

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    aiModel: (c) => {
      calls.push(c);
      const next = answers.shift();
      return next === undefined
        ? Promise.reject(new Error('The model was asked more than it should be'))
        : Promise.resolve({ json: next, usage: { inputTokens: 1, outputTokens: 1 } });
    },
    commands: (services) => composerCommands(services),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-composer-test-${randomBytes(6).toString('hex')}`,
    },
  });
  const s = await p.identity.signUp({
    email: 'owner@composer.test',
    password: 'a long and memorable passphrase',
    displayName: 'Owner',
    workspaceName: 'Shop',
  });
  await p.access.settle();
  const actor = { type: 'user' as const, id: s.session.user.id };
  ctx = { tenantId: s.tenantId, actor, access: p.access.for(s.tenantId, actor) };
  await run('workspace.update', { locale: { timeZone: 'Africa/Nairobi', baseCurrency: 'KES' } });
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

interface Rec {
  readonly id: string;
  readonly version: number;
  readonly values: Record<string, unknown>;
}
const create = (object: string, values: unknown): Promise<Rec> => run<Rec>('records.create', { object: `custom.${object}`, values });
const get = (object: string, id: string): Promise<Rec> => run<Rec>('records.get', { object: `custom.${object}`, id });
const told = async (): Promise<string[]> =>
  (await run<{ items: { title: string; body: string | null }[] }>('notifications.list', {})).items.map((n) => `${n.title}|${n.body ?? ''}`);

describe('Build with AI', () => {
  it('writes the records first, has them checked, and then what builds on them', async () => {
    const { objects, summary, scenarios, documents, reports, workflows } = shop;
    answers.push(
      { summary: flawed.summary, objects: flawed.objects },
      { objects: objects.filter((o) => o.name === 'Order'), scenarios, documents, reports, workflows },
      { scenarios: more },
    );
    const said: unknown[] = [];
    const { blueprint } = (await p.bus.execute({ ...ctx, progress: (x) => said.push(x['doing']) }, 'composer.draft', {
      description: 'A hardware shop that sells on order.',
    })) as { blueprint: BlueprintInput };
    expect(calls.map((c) => c.schemaName)).toEqual(['records', 'changes', 'changes']);
    expect(calls[1]?.messages.at(-1)?.content).toContain('Order, Total: Order line has no number or money field "Sum" to add up');
    expect(calls[2]?.messages.at(-1)?.content).toContain('Order: no example shows the rule "Something is ordered" refusing something');
    expect(blueprint).toMatchObject({ summary, objects: objects.map((o) => ({ name: o.name })) });
    expect(blueprint.scenarios).toHaveLength(2);
    expect(JSON.stringify(blueprint)).not.toContain('"Sum"');
    expect(calls[0]?.system).toContain('The roles people have: Owner, Admin');
    expect(calls[0]?.system).toContain('Amounts of money are in KES here');
    expect(said).toEqual([
      'Working out the records and rules',
      'Writing the papers, reports and examples',
      'Trying it on examples',
      'Correcting what did not work',
    ]);
  });

  it('changes a draft where it is asked to and leaves the rest as it was', async () => {
    calls.length = 0;
    const [customer] = shop.objects;
    answers.push({ objects: [{ ...customer, fields: [...(customer?.fields ?? []), { name: 'Email', type: 'email' }] }] });
    const whole = { ...shop, scenarios: [...(shop.scenarios ?? []), ...more] };
    const { blueprint } = await run<{ blueprint: BlueprintInput }>('composer.revise', { blueprint: whole, request: 'Keep an email too' });
    expect(blueprint.objects[0]?.fields.map((f) => f.name)).toEqual(['Name', 'Phone', 'Email']);
    expect(blueprint.objects.slice(1)).toEqual(whole.objects.slice(1));
    expect(blueprint.workflows).toEqual(whole.workflows);
  });

  it('builds records that add up, a document, a report and workflows from one description', async () => {
    const preview = await run<{
      problems: string[];
      report: { ok: boolean; issues: unknown[] };
      results: { name: string; ok: boolean }[];
      passed: boolean;
      metadataVersion: number;
    }>('composer.preview', { blueprint: shop });
    expect(preview.problems).toEqual([]);
    expect(preview.report).toMatchObject({ ok: true });
    expect(preview.results.filter((r) => !r.ok)).toEqual([]);
    expect(preview.passed).toBe(true);
    await run('composer.apply', { blueprint: shop, expectedVersion: preview.metadataVersion });
  });

  it('works out amounts, prints, reports and tells people as the records change', async () => {
    const juma = await create('customer', { name: 'Juma', phone: '+254 700 000000' });
    const cement = await create('item', { name: 'Cement', price: { amount: '850', currency: 'KES' } });
    const order = await create('order', { number: 'A1', customer: juma.id, dueDate: '2026-12-29', payment: 'onCredit' });
    const line = await create('orderLine', { order: order.id, item: cement.id, quantity: 10 });
    expect(line.values).toMatchObject({ unitPrice: { amount: '850', currency: 'KES' }, amount: { amount: '8500', currency: 'KES' } });
    const summed = await get('order', order.id);
    expect(summed.values).toMatchObject({ total: { amount: '8500', currency: 'KES' }, itemsSold: '1', credit: true });

    await run('records.transition', { object: 'custom.order', id: order.id, version: summed.version, event: 'confirm' });
    await p.events.relay();
    await p.workflows.tick();
    expect(await told()).toEqual(['Big order A1 for Juma|KES 8500, paid On credit']);
    const calls = await run<{ records: Rec[] }>('records.list', { object: 'custom.call' });
    expect(calls.records.map((r) => r.values)).toMatchObject([
      { about: 'Thank Juma', order: order.id, customer: juma.id, on: '2026-12-28', worth: { amount: '8500', currency: 'KES' } },
    ]);

    clock.set(new Date('2026-12-28T05:00:30Z'));
    expect(await p.triggers.fire()).toBeGreaterThanOrEqual(0);
    clock.set(new Date('2026-12-29T05:00:30Z'));
    await run('records.update', {
      object: 'custom.order',
      id: order.id,
      version: (await get('order', order.id)).version,
      values: { dueDate: '2026-12-30' },
    });
    expect(await p.triggers.fire()).toBe(1);
    await p.workflows.tick();
    expect(await told()).toContain('A1 is due tomorrow|');

    const { components } = await run<{ components: { id: string; type: string }[] }>('metadata.resolved', {});
    const id = (type: string): string => components.find((c) => c.type === type && c.id.includes(':custom.'))?.id ?? '';
    const printed = await run<{ name: string; base64: string }>('documents.render', { document: id('document'), id: order.id });
    expect(printed.name).toContain('Invoice');
    expect(Buffer.from(printed.base64, 'base64').toString('latin1')).toMatch(/^%PDF/);
    const report = await run<{ datasets: Record<string, unknown> }>('reports.run', { report: id('report'), to: '2026-12-31' });
    expect(JSON.stringify(report)).toContain('8500');
    expect(JSON.stringify(report)).toContain('Juma');
  });

  it('adds a report to what is there without describing any record again', async () => {
    const preview = await run<{ passed: boolean; problems: string[]; title: string }>('composer.preview', {
      blueprint: {
        summary: 'Calls by day',
        objects: [],
        reports: [{ name: 'Calls', parts: [{ title: 'Calls a day', of: 'Calls', show: 'line', by: 'On', every: 'day', date: 'On' }] }],
      },
    });
    expect(preview).toMatchObject({ problems: [], passed: true, title: 'Add Calls' });
  });
});
