/**
 * An AI app that builds a system through MCP alone: it reads how, tries a design, is told what is wrong with it,
 * builds it, and the records then keep the rules, also when two people save at once.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BlueprintInput } from '@ew/composer/blueprint';
import { composerCommands } from '@ew/composer/interview';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';
import { garage } from './garage';

interface Rec {
  readonly id: string;
  readonly version: number;
  readonly values: Record<string, unknown>;
}
interface Tried {
  readonly passed: boolean;
  readonly problems: string[];
  readonly remarks: string[];
  readonly notices: string[];
  readonly metadataVersion: number;
  readonly tests: { readonly passed: number; readonly failed: unknown[] };
}

let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
let workspace = '';
let agent = '';

const post = async (url: string, payload: object, token = ''): Promise<Record<string, unknown>> => {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({ method: 'POST', url, payload, headers: token === '' ? {} : { authorization: `Bearer ${token}` } });
  return JSON.parse(res.body) as Record<string, unknown>;
};
const rpc = async (method: string, params: object = {}): Promise<Record<string, unknown>> =>
  (await post(`/v1/workspaces/${workspace}/mcp`, { jsonrpc: '2.0', id: 1, method, params }, agent))['result'] as Record<string, unknown>;
const answer = async (name: string, args: object = {}): Promise<{ refused: boolean; text: string }> => {
  const r = (await rpc('tools/call', { name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { refused: r.isError === true, text: r.content[0]?.text ?? '' };
};
const tool = async <T>(name: string, args: object = {}): Promise<T> => {
  const { refused, text } = await answer(name, args);
  if (refused) throw new Error(text);
  return JSON.parse(text) as T;
};
const kes = (amount: string) => ({ amount, currency: 'KES' });
const make = (object: string, values: object): Promise<Rec> => tool<Rec>('records_create', { object: `custom.${object}`, values });
const get = (object: string, id: string): Promise<Rec> => tool<Rec>('records_get', { object: `custom.${object}`, id });
const change = async (object: string, id: string, values: object) =>
  answer('records_update', { object: `custom.${object}`, id, version: (await get(object, id)).version, values });
const move = async (object: string, id: string, event: string) =>
  answer('records_transition', { object: `custom.${object}`, id, version: (await get(object, id)).version, event });
const refusal = async (object: string, values: object): Promise<string> => {
  const r = await answer('records_create', { object: `custom.${object}`, values });
  return r.refused ? r.text : 'It was allowed';
};

beforeAll(async () => {
  t = await createTestDatabase();
  platform = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    commands: (services) => composerCommands(services),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-mcp-build-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test' }, () => undefined);
  const s = await post('/v1/auth/sign-up', {
    email: 'owner@mcp.test',
    password: 'a long and memorable passphrase',
    displayName: 'Owner',
    workspaceName: 'Garage',
  });
  workspace = String(s['workspaceId']);
  const made = await post(`/v1/workspaces/${workspace}/commands/agents.create`, { name: 'Builder', role: 'admin' }, String(s['token']));
  agent = (made['result'] as { token: string }).token;
});
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

describe('building through MCP', () => {
  it('is explained when the app connects, and in full by a tool', async () => {
    expect(String((await rpc('initialize'))['instructions'])).toContain('composer_guide');
    const { guide } = await tool<{ guide: string }>('composer_guide');
    expect(guide).toContain('"limited"');
    expect(guide).toContain('The roles people have: Owner, Admin');
  });

  it('says what is wrong with a design: rules in the wrong place, what no example shows, another currency', async () => {
    const weak = {
      ...garage,
      requirements: [{ need: 'Print a receipt', by: ['Receipt'] }],
      objects: garage.objects.map((o) =>
        o.name === 'Invoice line'
          ? {
              ...o,
              rules: [
                {
                  name: 'In stock',
                  conditions: [{ field: 'Pieces', is: 'lessOrEqual', otherField: 'Part.In stock' }],
                  message: 'Not in stock',
                },
              ],
            }
          : o,
      ),
    } as BlueprintInput;
    const tried = await tool<Tried>('composer_preview', { blueprint: weak, brief: true });
    expect(tried.remarks).toEqual([
      expect.stringContaining('Invoice line, rule "In stock": "Part.In stock" already counts this invoice line. Put the rule on Part'),
      '"Print a receipt" is said to be done by "Receipt", which is not in the blueprint',
      expect.stringContaining('Invoice line: no example shows the rule "In stock" refusing something'),
    ]);
    expect(tried.notices).toEqual([expect.stringContaining('Amounts are in KES, and this workspace adds up in USD')]);
  });

  it('gives the reasons with a refusal', async () => {
    const broken = JSON.parse(JSON.stringify(garage).replace('"formula":"[Pieces] * [Price]"', '"formula":"[Pieces] * [Cost]"')) as object;
    const r = await answer('composer_apply', { blueprint: broken, expectedVersion: 0 });
    expect(r).toMatchObject({ refused: true });
    expect(r.text).toContain('Invoice line has no field \\"Cost\\"');
  });

  it('builds the system once every rule and amount is shown to work', async () => {
    await tool('workspace_update', { locale: { baseCurrency: 'KES' } });
    const tried = await tool<Tried>('composer_preview', { blueprint: garage, brief: true });
    expect(tried).toMatchObject({ problems: [], remarks: [], notices: [], passed: true, tests: { failed: [] } });
    await tool('composer_apply', { blueprint: garage, expectedVersion: tried.metadataVersion });
    const { objects } = await tool<{ objects: { key: string; stages?: { key: string }[] }[] }>('metadata_resolved', { brief: true });
    expect(objects.map((o) => o.key)).toContain('custom.invoiceLine');
    expect(objects.find((o) => o.key === 'custom.invoice')?.stages?.map((s) => s.key)).toContain('writtenOff');
  });

  it('gives a bay to one car at a time, and a plate to one car', async () => {
    const car = await make('vehicle', { plate: 'KDA 100A', owner: 'Wanjiru' });
    const bay = await make('bay', { name: 'Bay 1' });
    const at = (from: string, until: string) => ({
      vehicle: car.id,
      bay: bay.id,
      from: `2027-03-01T${from}:00Z`,
      until: `2027-03-01T${until}:00Z`,
    });
    await make('booking', at('08:00', '10:00'));
    await make('booking', at('10:00', '11:00'));
    expect(await refusal('booking', at('09:30', '10:30'))).toContain('Bay 1: 1 wanted, none of 1 free');
    expect(await refusal('vehicle', { plate: 'KDA 100A', owner: 'Otieno' })).toContain('CONFLICT');
    const same = await Promise.all([1, 2].map(() => answer('records_create', { object: 'custom.booking', values: at('12:00', '13:00') })));
    expect(same.filter((r) => r.refused)).toHaveLength(1);
  });

  it('keeps stock and invoices right, also when two people sell the last parts at once', async () => {
    const car = await make('vehicle', { plate: 'KDB 200B', owner: 'Otieno' });
    const part = await make('part', { name: 'Oil filter', price: kes('1200') });
    expect(part.values['reorderAt']).toBe('5');
    await make('purchase', { part: part.id, pieces: 4 });
    const invoice = await make('invoice', { vehicle: car.id, labour: kes('3000'), discountPercent: '10' });
    expect(invoice.values['number'] ?? null).toBeNull();
    const line = { invoice: invoice.id, part: part.id, pieces: 3 };
    const both = await Promise.all([1, 2].map(() => answer('records_create', { object: 'custom.invoiceLine', values: line })));
    expect(both.filter((r) => r.refused).map((r) => r.text)).toEqual([expect.stringContaining('There are not that many in stock')]);
    const sold = JSON.parse(both.find((r) => !r.refused)?.text ?? '{}') as Rec;
    expect((await change('invoiceLine', sold.id, { pieces: 4 })).refused).toBe(false);
    expect((await change('invoiceLine', sold.id, { pieces: 3 })).refused).toBe(false);
    expect((await get('part', part.id)).values['inStock']).toBe('1');

    await move('invoice', invoice.id, 'issue');
    expect((await get('invoice', invoice.id)).values).toMatchObject({ number: 'INV-0001', total: kes('5940') });
    expect(await change('invoice', invoice.id, { labour: kes('1') })).toMatchObject({ refused: true });
    expect(await change('invoice', invoice.id, { note: 'Called' })).toMatchObject({ refused: false });
    await make('payment', { invoice: invoice.id, amount: kes('5000') });
    expect((await get('invoice', invoice.id)).values['balance']).toEqual(kes('940'));
    expect(await refusal('payment', { invoice: invoice.id, amount: kes('941') })).toContain('more than is owed');
    expect((await move('invoice', invoice.id, 'writeOff')).text).toContain('Only Owner');
  });

  it('changes what is there: a field for the vehicles there are, and a component by its schema', async () => {
    const more = {
      summary: 'Mileage',
      objects: [{ name: 'Vehicle', plural: 'Vehicles', fields: [{ name: 'Mileage', type: 'integer' }] }],
      scenarios: [],
    };
    const { metadataVersion } = await tool<Tried>('composer_preview', { blueprint: more, brief: true });
    await tool('composer_apply', { blueprint: more, expectedVersion: metadataVersion });
    const about = await tool<{ version: number; components: { id: string; type: string; props: object }[] }>('metadata_resolved', {
      object: 'custom.vehicle',
    });
    const owner = about.components.find((c) => c.id === 'field:custom.vehicle.owner');
    expect(about.components.map((c) => c.id)).toContain('field:custom.vehicle.mileage');
    expect(about.components.some((c) => c.id.includes('invoice'))).toBe(false);
    expect(await tool('metadata_schema', { type: 'field' })).toMatchObject({ properties: { label: expect.anything() as unknown } });
    const entry = { op: 'define', id: owner?.id, type: 'field', props: { ...owner?.props, label: 'Customer name' } };
    await tool('metadata_apply', {
      expectedVersion: about.version,
      changeSet: { title: 'Rename', source: 'ai', ops: [{ op: 'upsertEntry', entry }] },
    });
    const { objects } = await tool<{ objects: { key: string; fields: { label: string }[] }[] }>('metadata_resolved', { brief: true });
    expect(objects.find((o) => o.key === 'custom.vehicle')?.fields.map((f) => f.label)).toContain('Customer name');
  });
});
