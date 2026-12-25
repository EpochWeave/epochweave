import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, hotp, IDENTITY_MIGRATIONS, IdentityService, totpStep } from '@ew/platform/identity';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { STAFF_MIGRATIONS, StaffLog, StaffService, SupportGrants, type StaffActor } from '../../src';

let t: TestDatabase;
let staff: StaffService;
let grants: SupportGrants;
let ids: IdentityService;
const clock = new FixedClock(new Date('2026-12-25T09:00:00Z'));
const PASS = 'a long staff passphrase';
const box = {
  seal: (p: string, ctx: string) => `sealed:${ctx}:${Buffer.from(p).toString('base64')}`,
  open: (s: string, ctx: string) => {
    const prefix = `sealed:${ctx}:`;
    if (!s.startsWith(prefix)) throw new Error('wrong context');
    return Buffer.from(s.slice(prefix.length), 'base64').toString();
  },
};

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}
/** The authenticator's code now; each call moves the clock to a new 30-second step first. */
function totp(secret: string): string {
  clock.advance(30_000);
  return hotp(base32Decode(secret), totpStep(clock.now()));
}

const secrets = new Map<string, string>();
async function enrol(inviteToken: string): Promise<{ token: string; actor: StaffActor }> {
  const d = await staff.inviteDetails(inviteToken);
  secrets.set(d.email, d.secret);
  const r = await staff.acceptInvite(inviteToken, { password: PASS, code: totp(d.secret) });
  return { token: r.token, actor: { staff: r.session.staff, ip: '10.0.0.1' } };
}
async function signIn(email: string): Promise<string> {
  const { challenge } = await staff.signIn(email, PASS);
  return (await staff.verifySignIn(challenge, totp(secrets.get(email) ?? ''))).token;
}

let owner: StaffActor;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...STAFF_MIGRATIONS]);
  staff = new StaffService(t.db.owner, box, clock);
  grants = new SupportGrants(t.db.owner, staff, clock);
  ids = new IdentityService(t.db, clock);
  const first = await staff.createFirstOwner({ email: 'Founder@EpochWeave.test', name: 'Founder' });
  const e = await enrol(first.inviteToken);
  owner = e.actor;
}, 60_000);

afterAll(async () => {
  await t.drop();
});

describe('staff accounts', () => {
  it('makes the first owner once; a second call is refused', async () => {
    expect(owner.staff).toMatchObject({ email: 'founder@epochweave.test', roles: ['owner'], status: 'active', twoFactor: true });
    expect(await code(staff.createFirstOwner({ email: 'other@epochweave.test', name: 'O' }))).toBe('CONFLICT');
  });

  it('signs in with password then code; every failure reads the same', async () => {
    const token = await signIn('founder@epochweave.test');
    expect((await staff.authenticate(token)).staff.email).toBe('founder@epochweave.test');
    const wrong = await staff.signIn('founder@epochweave.test', 'not the passphrase').catch((e: unknown) => e as DomainError);
    const nobody = await staff.signIn('nobody@epochweave.test', PASS).catch((e: unknown) => e as DomainError);
    expect([(wrong as DomainError).message, (nobody as DomainError).message]).toEqual([
      'The email, password or code is not right',
      'The email, password or code is not right',
    ]);
  });

  it('refuses a customer token and a reused code', async () => {
    expect(await code(staff.authenticate('ews_not-a-real-token'))).toBe('UNAUTHENTICATED');
    expect(await code(staff.authenticate('plain-customer-token'))).toBe('UNAUTHENTICATED');
    const { challenge } = await staff.signIn('founder@epochweave.test', PASS);
    const c = totp(secrets.get('founder@epochweave.test') ?? '');
    await staff.verifySignIn(challenge, c);
    const again = await staff.signIn('founder@epochweave.test', PASS);
    expect(await code(staff.verifySignIn(again.challenge, c))).toBe('VALIDATION_FAILED');
  });

  it('locks sign-in after five failures', async () => {
    const inv = await staff.invite(owner, {
      email: 'lock@epochweave.test',
      name: 'Lock',
      roles: ['support'],
      reason: 'New support person',
    });
    await enrol(inv.inviteToken);
    for (let i = 0; i < 5; i++) expect(await code(staff.signIn('lock@epochweave.test', 'wrong passphrase!!'))).toBe('UNAUTHENTICATED');
    expect(await code(staff.signIn('lock@epochweave.test', PASS))).toBe('RATE_LIMITED');
    clock.advance(16 * 60_000);
    expect(await code(signIn('lock@epochweave.test'))).toBe('OK');
  });

  it('ends sessions after 30 idle minutes and after 8 hours', async () => {
    const token = await signIn('founder@epochweave.test');
    clock.advance(31 * 60_000);
    expect(await code(staff.authenticate(token))).toBe('UNAUTHENTICATED');
    const long = await signIn('founder@epochweave.test');
    // 16 × 29 minutes = 7 h 44 min: still inside 8 hours.
    for (let i = 0; i < 16; i++) {
      clock.advance(29 * 60_000);
      await staff.authenticate(long);
    }
    clock.advance(29 * 60_000);
    expect(await code(staff.authenticate(long))).toBe('UNAUTHENTICATED');
  });

  it('only owners manage staff; owners cannot change themselves; the last owner stays', async () => {
    const inv = await staff.invite(owner, { email: 'rev@epochweave.test', name: 'Rev', roles: ['reviewer'], reason: 'Module reviewer' });
    const rev = await enrol(inv.inviteToken);
    expect(await code(staff.invite(rev.actor, { email: 'x@epochweave.test', name: 'X', roles: ['owner'], reason: 'Trying it' }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(staff.setRoles(owner, owner.staff.id, ['reviewer'], 'Demote myself'))).toBe('FORBIDDEN');
    expect(await code(staff.invite(owner, { email: 'y@epochweave.test', name: 'Y', roles: ['king'], reason: 'Bad role' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(staff.invite(owner, { email: 'z@epochweave.test', name: 'Z', roles: ['support'], reason: 'no' }))).toBe(
      'VALIDATION_FAILED',
    );
    const changed = await staff.setRoles(owner, rev.actor.staff.id, ['reviewer', 'support'], 'Also does support');
    expect(changed.roles).toEqual(['reviewer', 'support']);
  });

  it('suspending ends sessions; a reset needs a new link and enrolment', async () => {
    const inv = await staff.invite(owner, { email: 'sus@epochweave.test', name: 'Sus', roles: ['operations'], reason: 'Operations hire' });
    const s = await enrol(inv.inviteToken);
    await staff.suspend(owner, s.actor.staff.id, 'Left the company');
    expect(await code(staff.authenticate(s.token))).toBe('UNAUTHENTICATED');
    expect(await code(staff.signIn('sus@epochweave.test', PASS))).toBe('UNAUTHENTICATED');
    const back = await staff.restore(owner, s.actor.staff.id, 'Came back');
    expect(back.staff.status).toBe('invited');
    const again = await enrol(back.inviteToken);
    expect(again.actor.staff.status).toBe('active');
    expect(await code(staff.inviteDetails(back.inviteToken))).toBe('NOT_FOUND');
  });

  it('a fresh code confirms a sensitive action once', async () => {
    const c = totp(secrets.get('founder@epochweave.test') ?? '');
    await staff.confirmCode(owner.staff.id, c);
    expect(await code(staff.confirmCode(owner.staff.id, c))).toBe('VALIDATION_FAILED');
  });
});

describe('the action log', () => {
  it('records staff work with reasons, and verifies', async () => {
    const entries = await staff.log.list({ staffId: owner.staff.id });
    expect(entries.map((e) => e.action)).toContain('staff.invite');
    expect(entries.filter((e) => e.action === 'staff.invite').map((e) => e.reason)).toContain('New support person');
    expect(await staff.log.verify()).toMatchObject({ ok: true });
    expect(await staff.log.csv()).toMatch(/^seq,at,staff,action/);
  });

  it('cannot be edited or deleted, even by the owner connection', async () => {
    await expect(t.db.owner.query("UPDATE ew.staff_log SET reason = 'nothing' WHERE seq = 1")).rejects.toThrow(/append-only/);
    await expect(t.db.owner.query('DELETE FROM ew.staff_log WHERE seq = 1')).rejects.toThrow(/append-only/);
    await expect(t.db.owner.query('TRUNCATE ew.staff_log')).rejects.toThrow(/append-only/);
  });

  it('notices a changed entry when the trigger is bypassed', async () => {
    const c = await t.db.owner.connect();
    try {
      await c.query('BEGIN');
      await c.query('ALTER TABLE ew.staff_log DISABLE TRIGGER staff_log_append_only');
      await c.query("UPDATE ew.staff_log SET reason = 'rewritten' WHERE seq = 2");
      const broken = await new StaffLog(c).verify();
      expect(broken).toMatchObject({ ok: false, brokenAt: 2, problem: 'its content was changed' });
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect(await staff.log.verify()).toMatchObject({ ok: true });
  });

  it('the customer runtime role cannot read staff tables', async () => {
    await expect(t.db.app.query('SELECT * FROM ew.staff')).rejects.toThrow(/permission denied/);
    await expect(t.db.app.query('SELECT * FROM ew.staff_log')).rejects.toThrow(/permission denied/);
    await expect(t.db.app.query('SELECT * FROM ew.staff_sessions')).rejects.toThrow(/permission denied/);
  });
});

describe('support access', () => {
  it('support asks; only that workspace sees it; the owner approves; reads are logged and shown', async () => {
    const shop = await ids.signUp({
      email: 'boss@shop.test',
      password: 'a long shop passphrase',
      displayName: 'Boss',
      workspaceName: 'Shop',
    });
    const other = await ids.signUp({
      email: 'boss@other.test',
      password: 'a long shop passphrase',
      displayName: 'O',
      workspaceName: 'Other',
    });
    const inv = await staff.invite(owner, { email: 'help@epochweave.test', name: 'Helper', roles: ['support'], reason: 'Support hire' });
    const help = (await enrol(inv.inviteToken)).actor;

    expect(await code(grants.read(help, shop.tenantId, 'setup', () => Promise.resolve(1)))).toBe('FORBIDDEN');
    expect(await code(grants.request(help, shop.tenantId, { reason: 'Invoices do not post', hours: 5 }))).toBe('VALIDATION_FAILED');
    const g = await grants.request(help, shop.tenantId, { reason: 'Invoices do not post', hours: 24 });
    expect(await code(grants.request(help, shop.tenantId, { reason: 'Again please', hours: 1 }))).toBe('CONFLICT');

    expect(await t.db.withTenant(other.tenantId, (c) => grants.list(c))).toEqual([]);
    expect(await code(t.db.withTenant(other.tenantId, (c) => grants.decide(c, g.id, other.session.user.id, true)))).toBe('NOT_FOUND');
    const seen = await t.db.withTenant(shop.tenantId, (c) => grants.list(c));
    expect(seen).toMatchObject([{ id: g.id, staffName: 'Helper', reason: 'Invoices do not post', status: 'requested' }]);

    await t.db.withTenant(shop.tenantId, (c) => grants.decide(c, g.id, shop.session.user.id, true));
    expect(await grants.read(help, shop.tenantId, 'setup', () => Promise.resolve('the setup'))).toBe('the setup');
    const log = await t.db.withTenant(shop.tenantId, (c) => grants.workspaceLog(c));
    expect(log.map((e) => e.action)).toEqual(['support.read', 'support.request']);
    expect(log[0]).toMatchObject({ staffName: 'Helper', reason: 'Invoices do not post' });
    expect(await t.db.withTenant(other.tenantId, (c) => grants.workspaceLog(c))).toEqual([]);

    // Staff without a grant of their own get nothing from someone else's.
    expect(await code(grants.read(owner, shop.tenantId, 'setup', () => Promise.resolve(1)))).toBe('FORBIDDEN');

    clock.advance(25 * 3_600_000);
    expect(await code(grants.read(help, shop.tenantId, 'setup', () => Promise.resolve(1)))).toBe('FORBIDDEN');
    expect((await grants.mine(help))[0]?.status).toBe('expired');
  });

  it('owners end access early; declined and lapsed requests give nothing', async () => {
    const shop = await ids.signUp({ email: 'b2@shop.test', password: 'a long shop passphrase', displayName: 'B2', workspaceName: 'Shop2' });
    const inv = await staff.invite(owner, { email: 'help2@epochweave.test', name: 'Helper 2', roles: ['support'], reason: 'Support hire' });
    const help = (await enrol(inv.inviteToken)).actor;
    const g = await grants.request(help, shop.tenantId, { reason: 'Checking a report', hours: 72 });
    await t.db.withTenant(shop.tenantId, (c) => grants.decide(c, g.id, shop.session.user.id, true));
    await t.db.withTenant(shop.tenantId, (c) => grants.end(c, g.id));
    expect(await code(grants.read(help, shop.tenantId, 'setup', () => Promise.resolve(1)))).toBe('FORBIDDEN');

    const d = await grants.request(help, shop.tenantId, { reason: 'Another look', hours: 1 });
    await t.db.withTenant(shop.tenantId, (c) => grants.decide(c, d.id, shop.session.user.id, false));
    expect(await code(grants.read(help, shop.tenantId, 'setup', () => Promise.resolve(1)))).toBe('FORBIDDEN');

    const late = await grants.request(help, shop.tenantId, { reason: 'One more look', hours: 1 });
    clock.advance(8 * 86_400_000);
    expect(await code(t.db.withTenant(shop.tenantId, (c) => grants.decide(c, late.id, shop.session.user.id, true)))).toBe('CONFLICT');
  });

  it('the customer role cannot widen a grant or move it to another staff member', async () => {
    await expect(t.db.app.query('UPDATE ew.support_grants SET hours = 72')).rejects.toThrow(/permission denied/);
    await expect(t.db.app.query('UPDATE ew.support_grants SET staff_id = staff_id')).rejects.toThrow(/permission denied/);
    await expect(t.db.app.query('INSERT INTO ew.support_grants (id) VALUES (gen_random_uuid())')).rejects.toThrow(/permission denied/);
  });

  it('only support and owners may ask', async () => {
    const inv = await staff.invite(owner, { email: 'ops@epochweave.test', name: 'Ops', roles: ['operations'], reason: 'Ops hire' });
    const ops = (await enrol(inv.inviteToken)).actor;
    const shop = await ids.signUp({ email: 'b3@shop.test', password: 'a long shop passphrase', displayName: 'B3', workspaceName: 'Shop3' });
    expect(await code(grants.request(ops, shop.tenantId, { reason: 'Just looking', hours: 1 }))).toBe('FORBIDDEN');
  });
});
