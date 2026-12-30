import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { IDENTITY_MIGRATIONS, IdentityService } from '../../src';

let t: TestDatabase;
let ids: IdentityService;
const clock = new FixedClock(new Date('2026-12-20T09:00:00Z'));
const PASS = 'a long and memorable passphrase';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS]);
  ids = new IdentityService(t.db, clock);
});
afterAll(async () => {
  await t.drop();
});

describe('identity', () => {
  it('signs up into a new workspace as its owner, then signs in and out', async () => {
    const up = await ids.signUp({ email: 'Owner@Shop.test', password: PASS, displayName: 'Owner', workspaceName: 'Shop' });
    expect(await ids.workspaces(up.session.user.id)).toEqual([{ tenantId: up.tenantId, workspaceName: 'Shop', role: 'owner' }]);
    expect((await ids.authenticate(up.token)).user.email).toBe('owner@shop.test');
    const again = await ids.signIn('owner@shop.test', PASS);
    if (!('token' in again)) throw new Error('expected a session');
    await ids.signOut(again.token);
    expect(await code(ids.authenticate(again.token))).toBe('UNAUTHENTICATED');
    expect((await ids.authenticate(up.token)).user.email).toBe('owner@shop.test');
  });

  it('does not reveal whether the email or the password was wrong', async () => {
    await ids.signUp({ email: 'x@shop.test', password: PASS, displayName: 'X', workspaceName: 'X' });
    const a = await ids.signIn('x@shop.test', 'wrong passphrase here').catch((e: unknown) => e as DomainError);
    const b = await ids.signIn('nobody@shop.test', PASS).catch((e: unknown) => e as DomainError);
    expect([(a as DomainError).message, (b as DomainError).message]).toEqual([
      'The email or password is not right',
      'The email or password is not right',
    ]);
  });

  it('refuses a second account with the same email', async () => {
    await ids.signUp({ email: 'dup@shop.test', password: PASS, displayName: 'D', workspaceName: 'D' });
    expect(await code(ids.signUp({ email: 'DUP@shop.test', password: PASS, displayName: 'D', workspaceName: 'D2' }))).toBe('CONFLICT');
  });

  it('leaves no workspace without an owner when a sign-up is refused, also when two race for one email', async () => {
    const ask = (workspaceName: string) => ids.signUp({ email: 'race@shop.test', password: PASS, displayName: 'R', workspaceName });
    const said = await Promise.all([code(ask('Race 1')), code(ask('Race 2'))]);
    expect(said.sort()).toEqual(['CONFLICT', 'OK']);
    expect(await code(ask('Race 3'))).toBe('CONFLICT');
    const { rows } = await t.owner.query<{ n: string }>("SELECT count(*) AS n FROM ew.tenants WHERE name LIKE 'Race %'");
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('sessions expire', async () => {
    const s = await ids.signUp({ email: 'exp@shop.test', password: PASS, displayName: 'E', workspaceName: 'E' });
    clock.advance(15 * 86_400_000);
    expect(await code(ids.authenticate(s.token))).toBe('UNAUTHENTICATED');
    clock.advance(-15 * 86_400_000);
  });

  it('invites a member by email; only that email can accept, once', async () => {
    const owner = await ids.signUp({ email: 'boss@co.test', password: PASS, displayName: 'Boss', workspaceName: 'Co' });
    const inv = await ids.invite(owner.tenantId, owner.session.user.id, 'new@co.test', 'member');
    const stranger = await ids.signUp({ email: 'stranger@co.test', password: PASS, displayName: 'S', workspaceName: 'S' });
    expect(await code(ids.acceptInvitation(inv.token, stranger.session.user))).toBe('FORBIDDEN');
    const invitee = await ids.signUp({ email: 'new@co.test', password: PASS, displayName: 'New', workspaceName: 'Own' });
    const m = await ids.acceptInvitation(inv.token, invitee.session.user);
    expect(m).toEqual({ tenantId: owner.tenantId, workspaceName: 'Co', role: 'member' });
    expect(await code(ids.acceptInvitation(inv.token, invitee.session.user))).toBe('NOT_FOUND');
  });

  // Who may invite or change roles is decided by access control (see the members commands).
  it('a workspace always keeps an owner', async () => {
    const owner = await ids.signUp({ email: 'own@w.test', password: PASS, displayName: 'O', workspaceName: 'W' });
    const inv = await ids.invite(owner.tenantId, owner.session.user.id, 'adm@w.test', 'admin');
    const admin = await ids.signUp({ email: 'adm@w.test', password: PASS, displayName: 'A', workspaceName: 'A' });
    await ids.acceptInvitation(inv.token, admin.session.user);
    expect(await code(ids.setRole(owner.tenantId, owner.session.user.id, 'admin'))).toBe('CONFLICT');
    await ids.setRole(owner.tenantId, admin.session.user.id, 'owner');
    expect((await ids.members(owner.tenantId)).map((m) => m.role).sort()).toEqual(['owner', 'owner']);
    await ids.setRole(owner.tenantId, owner.session.user.id, undefined);
    expect(await code(ids.roleIn(owner.tenantId, owner.session.user.id))).toBe('FORBIDDEN');
    expect(await code(ids.setRole(owner.tenantId, admin.session.user.id, undefined))).toBe('CONFLICT');
  });

  it('invitations of one workspace are invisible to another', async () => {
    const a = await ids.signUp({ email: 'a@iso.test', password: PASS, displayName: 'A', workspaceName: 'A' });
    const b = await ids.signUp({ email: 'b@iso.test', password: PASS, displayName: 'B', workspaceName: 'B' });
    await ids.invite(a.tenantId, a.session.user.id, 'guest@iso.test', 'viewer');
    const seen = await t.db.withTenant(b.tenantId, async (c) => (await c.query('SELECT * FROM ew.invitations')).rowCount);
    expect(seen).toBe(0);
  });

  it('agent tokens work until revoked, expired, or their person leaves', async () => {
    const owner = await ids.signUp({ email: 'agents@w.test', password: PASS, displayName: 'O', workspaceName: 'W' });
    const { agent, token } = await ids.createAgent({
      tenantId: owner.tenantId,
      userId: owner.session.user.id,
      name: 'Helper',
      role: 'member',
    });
    expect(await ids.authenticateAgent(token)).toMatchObject({ id: agent.id, userId: owner.session.user.id, role: 'member' });
    expect(await code(ids.authenticateAgent('ewa_not-a-real-token-at-all'))).toBe('UNAUTHENTICATED');
    expect(await code(ids.authenticate(token))).toBe('UNAUTHENTICATED');
    const soon = await ids.createAgent({
      tenantId: owner.tenantId,
      userId: owner.session.user.id,
      name: 'Short',
      role: 'member',
      expiresAt: new Date(clock.now().getTime() + 1000).toISOString(),
    });
    clock.advance(2000);
    expect(await code(ids.authenticateAgent(soon.token))).toBe('UNAUTHENTICATED');
    expect((await ids.agents(owner.tenantId)).map((a) => a.name)).toEqual(['Helper', 'Short']);
    await ids.revokeAgent(owner.tenantId, agent.id);
    expect(await code(ids.authenticateAgent(token))).toBe('UNAUTHENTICATED');
    expect(await code(ids.revokeAgent(owner.tenantId, agent.id))).toBe('NOT_FOUND');

    const inv = await ids.invite(owner.tenantId, owner.session.user.id, 'leaver@w.test', 'member');
    const leaver = await ids.signUp({ email: 'leaver@w.test', password: PASS, displayName: 'L', workspaceName: 'L' });
    await ids.acceptInvitation(inv.token, leaver.session.user);
    const theirs = await ids.createAgent({ tenantId: owner.tenantId, userId: leaver.session.user.id, name: 'Theirs', role: 'member' });
    await ids.setRole(owner.tenantId, leaver.session.user.id, undefined);
    expect(await code(ids.authenticateAgent(theirs.token))).toBe('UNAUTHENTICATED');
  });
});
