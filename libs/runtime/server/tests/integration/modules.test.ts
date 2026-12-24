/**
 * Modules from the registry: what a workspace can install, and installing, then removing, one
 * through a checked change set, the way the Modules page does it. Real Postgres and OpenFGA.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let member: string;

interface Listing {
  key: string;
  name: string;
  tier: string;
  latest: string;
  versions: string[];
}
interface Resolved {
  version: number;
  modules: { key: string; version: string }[];
  components: { id: string }[];
}

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
const resolved = () => run<Resolved>('metadata.resolved', {});
async function failure(x: Promise<unknown>): Promise<{ code?: string }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string };
  }
}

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
      storeName: `ew-modules-test-${randomBytes(6).toString('hex')}`,
    },
    clock: new FixedClock(new Date('2026-12-24T08:00:00Z')),
  });
  const s = await p.identity.signUp({ email: 'owner@mods.test', password: PASS, displayName: 'Owner', workspaceName: 'Mods' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  const inv = await run<{ token: string }>('members.invite', { email: 'member@mods.test', role: 'member' });
  const m = await p.identity.signUp({ email: 'member@mods.test', password: PASS, displayName: 'Member', workspaceName: 'M' });
  await p.identity.acceptInvitation(inv.token, m.session.user);
  member = m.session.user.id;
  await p.access.flush();
}, 120_000);

afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('modules', () => {
  it('list what the registry offers, one entry per module with its versions', async () => {
    const { modules } = await run<{ modules: Listing[] }>('modules.available', {});
    const accounting = modules.find((m) => m.key === 'accounting');
    expect(accounting).toMatchObject({ name: 'Accounting', tier: 'official' });
    expect(accounting?.versions[0]).toBe(accounting?.latest);
    expect(new Set(modules.map((m) => m.key)).size).toBe(modules.length);
    expect(modules.map((m) => m.name)).toEqual([...modules.map((m) => m.name)].sort((a, b) => a.localeCompare(b)));
  });

  it('install a module with a checked change set, and remove it the same way', async () => {
    const latest = (await run<{ modules: Listing[] }>('modules.available', {})).modules.find((m) => m.key === 'accounting')?.latest ?? '';
    const install = { title: 'Install Accounting', source: 'user', ops: [{ op: 'installModule', module: 'accounting', version: latest }] };
    // Only people who may change the workspace's metadata install modules.
    expect((await failure(run('metadata.apply', { expectedVersion: 0, changeSet: install }, member))).code).toBe('FORBIDDEN');
    const report = await run<{ ok: boolean }>('metadata.check', { changeSet: install });
    expect(report.ok).toBe(true);
    await run('metadata.apply', { expectedVersion: (await resolved()).version, changeSet: install });
    const after = await resolved();
    expect(after.modules).toEqual([expect.objectContaining({ key: 'accounting', version: latest })]);
    expect(after.components.some((c) => c.id.startsWith('object:accounting.'))).toBe(true);

    const remove = { title: 'Remove Accounting', source: 'user', ops: [{ op: 'uninstallModule', module: 'accounting' }] };
    await run('metadata.apply', { expectedVersion: after.version, changeSet: remove });
    const gone = await resolved();
    expect(gone.modules).toEqual([]);
    expect(gone.components.some((c) => c.id.startsWith('object:accounting.'))).toBe(false);
  });
});
