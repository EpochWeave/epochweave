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
  await t.db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS]);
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
    expect(await code(ids.invite(owner.tenantId, invitee.session.user.id, 'other@co.test', 'member'))).toBe('FORBIDDEN');
  });

  it('a workspace always keeps an owner, and only owners create owners', async () => {
    const owner = await ids.signUp({ email: 'own@w.test', password: PASS, displayName: 'O', workspaceName: 'W' });
    const inv = await ids.invite(owner.tenantId, owner.session.user.id, 'adm@w.test', 'admin');
    const admin = await ids.signUp({ email: 'adm@w.test', password: PASS, displayName: 'A', workspaceName: 'A' });
    await ids.acceptInvitation(inv.token, admin.session.user);
    expect(await code(ids.setRole(owner.tenantId, owner.session.user.id, owner.session.user.id, 'admin'))).toBe('CONFLICT');
    expect(await code(ids.setRole(owner.tenantId, admin.session.user.id, admin.session.user.id, 'owner'))).toBe('FORBIDDEN');
    await ids.setRole(owner.tenantId, owner.session.user.id, admin.session.user.id, 'owner');
    await ids.setRole(owner.tenantId, admin.session.user.id, owner.session.user.id, undefined);
    expect(await code(ids.roleIn(owner.tenantId, owner.session.user.id))).toBe('FORBIDDEN');
  });

  it('invitations of one workspace are invisible to another', async () => {
    const a = await ids.signUp({ email: 'a@iso.test', password: PASS, displayName: 'A', workspaceName: 'A' });
    const b = await ids.signUp({ email: 'b@iso.test', password: PASS, displayName: 'B', workspaceName: 'B' });
    await ids.invite(a.tenantId, a.session.user.id, 'guest@iso.test', 'viewer');
    const seen = await t.db.withTenant(b.tenantId, async (c) => (await c.query('SELECT * FROM ew.invitations')).rowCount);
    expect(seen).toBe(0);
  });
});
