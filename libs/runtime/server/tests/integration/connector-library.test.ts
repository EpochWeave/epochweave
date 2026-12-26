/**
 * The connector library (ADR 0042): at start the console gets each library connector once as a
 * draft, never published; drafts staff delete or edit are left alone; an
 * untouched draft follows its file when the file changes.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { CommandContext } from '@ew/platform/commands';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, seedConnectorLibrary, type Platform } from '../../src';
import { readConnectorLibrary } from '../../src/registry/connector-library';
import { TestStaff } from './staff-helpers';

const LIBRARY = fileURLToPath(new URL('../../../../../connectors/library/', import.meta.url));
const clock = new FixedClock(new Date('2026-12-26T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let reviewer: StaffActor;
let shop: { tenant: string; owner: string };

const library = readConnectorLibrary(LIBRARY) as { key: string; version: string }[];
const def = (key: string): Record<string, unknown> =>
  structuredClone(library.find((d) => d.key === key)) as unknown as Record<string, unknown>;

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-conlib-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
  });
  const staff = new TestStaff(p, clock);
  const owner = await staff.owner();
  reviewer = await staff.invite(owner, 'reviewer@epochweave.test', ['reviewer']);
  const s = await p.identity.signUp({
    email: 'owner@shop.test',
    password: 'a long and memorable passphrase',
    displayName: 'Shop owner',
    workspaceName: 'Shop',
  });
  shop = { tenant: s.tenantId, owner: s.session.user.id };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('the connector library', () => {
  it('adds every library connector to the console once, as an unpublished draft', async () => {
    const first = await seedConnectorLibrary(p.connectorRegistry, LIBRARY);
    expect(first.added.sort()).toEqual(library.map((d) => d.key).sort());
    const listed = await p.consoleConnectors.list(reviewer);
    expect(listed).toHaveLength(library.length);
    for (const l of listed) expect(l).toMatchObject({ official: true, published: null, newest: { version: '1.0.0', status: 'draft' } });
    expect(await seedConnectorLibrary(p.connectorRegistry, LIBRARY)).toEqual({ added: [], refreshed: [] });
    const ctx: CommandContext = {
      tenantId: shop.tenant,
      actor: { type: 'user', id: shop.owner },
      access: p.access.for(shop.tenant, { type: 'user', id: shop.owner }),
    };
    expect(await p.bus.execute(ctx, 'connectors.catalog', { brief: true })).toEqual([]);
  });

  it('leaves drafts staff deleted or edited alone, and refreshes untouched ones', async () => {
    await p.consoleConnectors.deleteDraft(reviewer, 'discord', '1.0.0', 'Not needed for our clients');
    const slack = def('slack');
    await p.consoleConnectors.saveDraft(reviewer, { ...slack, summary: 'Our own words for Slack' }, 'Clearer summary');

    const changed = [
      { ...def('discord'), summary: 'Changed in the library' },
      { ...slack, summary: 'Changed in the library' },
      { ...def('trello'), version: '1.0.1', summary: 'Changed in the library' },
      def('mpesa'),
    ];
    expect(await p.connectorRegistry.seedLibrary(changed)).toEqual({ added: [], refreshed: ['trello'] });

    const listed = await p.consoleConnectors.list(reviewer);
    expect(listed.find((l) => l.key === 'discord')).toBeUndefined();
    const trello = await p.consoleConnectors.connector(reviewer, 'trello');
    expect(trello.versions.map((v) => [v.version, v.status])).toEqual([['1.0.1', 'draft']]);
    const ownSlack = await p.consoleConnectors.connector(reviewer, 'slack');
    expect(ownSlack.versions.map((v) => v.definition.summary)).toEqual(['Our own words for Slack']);
  });
});
