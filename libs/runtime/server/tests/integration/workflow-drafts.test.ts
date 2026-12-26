/**
 * Workflow drafts saved on the server as people edit: saved, read back, listed, discarded, kept to
 * their workspace, and only for people who manage metadata.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-26T09:00:00Z'));
let t: TestDatabase;
let p: Platform;
let shop: { tenant: string; owner: string; member: string };
let other: { tenant: string; owner: string };

const run = <T = unknown>(tenantId: string, id: string, command: string, input: unknown = {}): Promise<T> =>
  p.bus.execute(
    { tenantId, actor: { type: 'user', id }, access: p.access.for(tenantId, { type: 'user', id }) } satisfies CommandContext,
    command,
    input,
  ) as Promise<T>;
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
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
      storeName: `ew-drafts-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
  });
  const s = await p.identity.signUp({ email: 'boss@shop.test', password: PASS, displayName: 'Boss', workspaceName: 'Shop' });
  const m = await p.identity.signUp({ email: 'clerk@shop.test', password: PASS, displayName: 'Clerk', workspaceName: 'Clerk own' });
  const inv = await p.identity.invite(s.tenantId, s.session.user.id, 'clerk@shop.test', 'member');
  await p.identity.acceptInvitation(inv.token, m.session.user);
  const x = await p.identity.signUp({ email: 'boss@other.test', password: PASS, displayName: 'Other', workspaceName: 'Other' });
  shop = { tenant: s.tenantId, owner: s.session.user.id, member: m.session.user.id };
  other = { tenant: x.tenantId, owner: x.session.user.id };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('workflow drafts', () => {
  const props = { name: 'Welcome deals', trigger: { type: 'manual' }, steps: [{ id: 'post', type: 'connectorAction', connection: '' }] };

  it('saves an unfinished draft, reads it back, lists it and discards it', async () => {
    expect(await run(shop.tenant, shop.owner, 'workflows.draft', { workflow: 'workflow:custom.welcome' })).toBeNull();
    expect(await run(shop.tenant, shop.owner, 'workflows.saveDraft', { workflow: 'workflow:custom.welcome', props })).toEqual({
      savedAt: '2026-12-26T09:00:00.000Z',
    });
    clock.advance(60_000);
    await run(shop.tenant, shop.owner, 'workflows.saveDraft', {
      workflow: 'workflow:custom.welcome',
      props: { ...props, name: 'Welcome' },
    });
    expect(await run(shop.tenant, shop.owner, 'workflows.draft', { workflow: 'workflow:custom.welcome' })).toMatchObject({
      props: { name: 'Welcome' },
      savedAt: '2026-12-26T09:01:00.000Z',
      savedBy: { type: 'user', id: shop.owner },
    });
    expect(await run(shop.tenant, shop.owner, 'workflows.drafts')).toEqual([
      { workflow: 'workflow:custom.welcome', name: 'Welcome', savedAt: '2026-12-26T09:01:00.000Z' },
    ]);
    // Other workspaces see nothing of it.
    expect(await run(other.tenant, other.owner, 'workflows.drafts')).toEqual([]);
    expect(await run(other.tenant, other.owner, 'workflows.draft', { workflow: 'workflow:custom.welcome' })).toBeNull();
    await run(shop.tenant, shop.owner, 'workflows.discardDraft', { workflow: 'workflow:custom.welcome' });
    expect(await run(shop.tenant, shop.owner, 'workflows.drafts')).toEqual([]);
  });

  it('refuses what is not a workflow draft, and people who do not manage metadata', async () => {
    expect(await code(run(shop.tenant, shop.owner, 'workflows.saveDraft', { workflow: 'object:custom.x', props }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(run(shop.tenant, shop.owner, 'workflows.saveDraft', { workflow: 'workflow:custom.x', props: { name: 'x' } }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(run(shop.tenant, shop.member, 'workflows.saveDraft', { workflow: 'workflow:custom.x', props }))).toBe('FORBIDDEN');
  });
});
