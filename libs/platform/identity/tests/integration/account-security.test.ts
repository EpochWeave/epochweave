import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { base32Decode, hotp, IDENTITY_MIGRATIONS, IdentityService, totpStep } from '../../src';

let t: TestDatabase;
let ids: IdentityService;
let bare: IdentityService;
const clock = new FixedClock(new Date('2026-12-20T09:00:00Z'));
const PASS = 'a long and memorable passphrase';
/** Stands in for the platform's secret box: reversible, bound to its context. */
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
function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error('expected a value');
  return v;
}
const codeNow = (secret: string, offset = 0) => hotp(base32Decode(secret), totpStep(clock.now()) + offset);
let n = 0;
async function person(): Promise<{ userId: string; email: string; token: string; sessionId: string }> {
  const email = `p${++n}@shop.test`;
  const up = await ids.signUp({ email, password: PASS, displayName: `P${n}`, workspaceName: `W${n}` });
  return { userId: up.session.user.id, email, token: up.token, sessionId: up.session.sessionId };
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS]);
  ids = new IdentityService(t.db, clock, {}, box);
  bare = new IdentityService(t.db, clock);
});
afterAll(async () => {
  await t.drop();
});

describe('your account', () => {
  it('renames you and shows what secures the account', async () => {
    const p = await person();
    expect((await ids.setDisplayName(p.userId, '  Amina Otieno ')).displayName).toBe('Amina Otieno');
    expect(await ids.account(p.userId)).toMatchObject({
      hasPassword: true,
      mfa: false,
      providers: [],
      user: { displayName: 'Amina Otieno' },
    });
    expect(await code(ids.setDisplayName(p.userId, '   '))).toBe('VALIDATION_FAILED');
  });

  it('changes the password only with the current one, and ends the other sessions', async () => {
    const p = await person();
    const other = await ids.signIn(p.email, PASS);
    expect(await code(ids.changePassword(p.userId, 'not the passphrase', 'another long passphrase', p.sessionId))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(ids.changePassword(p.userId, PASS, 'short', p.sessionId))).toBe('VALIDATION_FAILED');
    await ids.changePassword(p.userId, PASS, 'another long passphrase', p.sessionId);
    expect((await ids.authenticate(p.token)).user.id).toBe(p.userId);
    expect('token' in other && (await code(ids.authenticate(other.token)))).toBe('UNAUTHENTICATED');
    expect(await code(ids.signIn(p.email, PASS))).toBe('UNAUTHENTICATED');
    expect(await code(ids.signIn(p.email, 'another long passphrase'))).toBe('OK');
  });

  it('lists sessions and ends one or all others', async () => {
    const p = await person();
    const a = await ids.signIn(p.email, PASS);
    await ids.signIn(p.email, PASS);
    await ids.noteSession(p.sessionId, 'Mozilla/5.0 (Phone)');
    const list = await ids.sessions(p.userId);
    expect(list).toHaveLength(3);
    expect(list.find((s) => s.id === p.sessionId)?.userAgent).toBe('Mozilla/5.0 (Phone)');
    if (!('session' in a)) throw new Error('expected a session');
    await ids.endSession(p.userId, a.session.sessionId);
    expect(await code(ids.authenticate(a.token))).toBe('UNAUTHENTICATED');
    await ids.endOtherSessions(p.userId, p.sessionId);
    expect((await ids.sessions(p.userId)).map((s) => s.id)).toEqual([p.sessionId]);
    const q = await person();
    expect(await code(ids.endSession(q.userId, p.sessionId))).toBe('NOT_FOUND');
  });
});

describe('password reset', () => {
  it('works once, within the hour, and ends every session', async () => {
    const p = await person();
    expect(await ids.requestPasswordReset('nobody@shop.test')).toBeUndefined();
    const r = await ids.requestPasswordReset(p.email.toUpperCase());
    if (!r) throw new Error('expected a token');
    await ids.resetPassword(r.token, 'a fresh long passphrase');
    expect(await code(ids.authenticate(p.token))).toBe('UNAUTHENTICATED');
    expect(await code(ids.resetPassword(r.token, 'yet another passphrase'))).toBe('VALIDATION_FAILED');
    expect(await code(ids.signIn(p.email, 'a fresh long passphrase'))).toBe('OK');

    const late = await ids.requestPasswordReset(p.email);
    clock.advance(61 * 60_000);
    expect(await code(ids.resetPassword(must(late).token, 'yet another passphrase'))).toBe('VALIDATION_FAILED');
    clock.advance(-61 * 60_000);
    expect(await code(ids.resetPassword('made-up', 'yet another passphrase'))).toBe('VALIDATION_FAILED');
  });
});

describe('repeated wrong passwords', () => {
  it('pause password sign-in to the account for 15 minutes, and a reset lifts the pause', async () => {
    const p = await person();
    for (let i = 0; i < 9; i++) expect(await code(ids.signIn(p.email, 'not the passphrase'))).toBe('UNAUTHENTICATED');
    expect(await code(ids.signIn(p.email, PASS))).toBe('OK');
    for (let i = 0; i < 10; i++) expect(await code(ids.signIn(p.email, 'not the passphrase'))).toBe('UNAUTHENTICATED');
    expect(await code(ids.signIn(p.email, PASS))).toBe('RATE_LIMITED');
    clock.advance(16 * 60_000);
    expect(await code(ids.signIn(p.email, PASS))).toBe('OK');

    for (let i = 0; i < 10; i++) await code(ids.signIn(p.email, 'not the passphrase'));
    const r = must(await ids.requestPasswordReset(p.email));
    await ids.resetPassword(r.token, 'a fresh long passphrase');
    expect(await code(ids.signIn(p.email, 'a fresh long passphrase'))).toBe('OK');
  });
});

describe('two-factor sign-in', () => {
  it('needs a code after the password, once set up', async () => {
    const p = await person();
    const { secret, uri } = await ids.beginMfa(p.userId);
    expect(uri).toContain(`secret=${secret}`);
    expect(await code(ids.enableMfa(p.userId, '000000'))).toBe('VALIDATION_FAILED');
    const { recoveryCodes } = await ids.enableMfa(p.userId, codeNow(secret));
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    expect((await ids.account(p.userId)).mfa).toBe(true);

    const first = await ids.signIn(p.email, PASS);
    expect(first).toMatchObject({ mfaRequired: true });
    if (!('challenge' in first)) throw new Error('expected a challenge');
    // The code used to switch it on cannot be used again.
    expect(await code(ids.completeMfa(first.challenge, codeNow(secret)))).toBe('VALIDATION_FAILED');
    clock.advance(30_000);
    const s = await ids.completeMfa(first.challenge, codeNow(secret));
    expect((await ids.authenticate(s.token)).user.id).toBe(p.userId);
    expect(await code(ids.completeMfa(first.challenge, codeNow(secret)))).toBe('UNAUTHENTICATED');
  });

  it('takes a recovery code once, and ends the challenge after five wrong codes', async () => {
    const p = await person();
    const { secret } = await ids.beginMfa(p.userId);
    const { recoveryCodes } = await ids.enableMfa(p.userId, codeNow(secret));
    const rc = must(recoveryCodes[0]);
    const a = await ids.signIn(p.email, PASS);
    if (!('challenge' in a)) throw new Error('expected a challenge');
    expect(await code(ids.completeMfa(a.challenge, rc.toUpperCase().replace('-', ' ')))).toBe('OK');
    const b = await ids.signIn(p.email, PASS);
    if (!('challenge' in b)) throw new Error('expected a challenge');
    expect(await code(ids.completeMfa(b.challenge, rc))).toBe('VALIDATION_FAILED');
    for (let i = 0; i < 4; i++) expect(await code(ids.completeMfa(b.challenge, '123456'))).toBe('VALIDATION_FAILED');
    clock.advance(60_000);
    expect(await code(ids.completeMfa(b.challenge, codeNow(secret)))).toBe('UNAUTHENTICATED');
  });

  it('turns off with the password and a code; challenges expire', async () => {
    const p = await person();
    const { secret } = await ids.beginMfa(p.userId);
    await ids.enableMfa(p.userId, codeNow(secret));
    const c = await ids.signIn(p.email, PASS);
    clock.advance(11 * 60_000);
    if (!('challenge' in c)) throw new Error('expected a challenge');
    expect(await code(ids.completeMfa(c.challenge, codeNow(secret)))).toBe('UNAUTHENTICATED');
    expect(await code(ids.disableMfa(p.userId, 'not the passphrase', codeNow(secret)))).toBe('VALIDATION_FAILED');
    await ids.disableMfa(p.userId, PASS, codeNow(secret));
    expect(await ids.signIn(p.email, PASS)).toHaveProperty('token');
  });

  it('is refused without the platform secret keys, and the sealed secret is bound to its account', async () => {
    const p = await person();
    expect(await code(bare.beginMfa(p.userId))).toBe('NOT_CONFIGURED');
    await ids.beginMfa(p.userId);
    const row = await t.db.app.query<{ secret_sealed: string }>('SELECT secret_sealed FROM ew.user_mfa WHERE user_id = $1', [p.userId]);
    expect(must(row.rows[0]).secret_sealed).toContain(`user/${p.userId}/totp`);
  });
});

describe('single sign-on', () => {
  it('links by subject, then by verified email; creates an account otherwise', async () => {
    const p = await person();
    const linked = await ids.signInExternal({ provider: 'acme', subject: 's-1', email: p.email, emailVerified: true, name: 'X' });
    expect(linked).toMatchObject({ created: false, session: { user: { id: p.userId } } });
    const again = await ids.signInExternal({ provider: 'acme', subject: 's-1', email: undefined, emailVerified: false, name: undefined });
    expect(again.session.user.id).toBe(p.userId);
    expect((await ids.account(p.userId)).providers).toEqual(['acme']);

    expect(
      await code(ids.signInExternal({ provider: 'acme', subject: 's-2', email: 'new@shop.test', emailVerified: false, name: 'N' })),
    ).toBe('UNAUTHENTICATED');
    const made = await ids.signInExternal({ provider: 'acme', subject: 's-2', email: 'New@Shop.test', emailVerified: true, name: 'Njeri' });
    expect(made).toMatchObject({ created: true, session: { user: { email: 'new@shop.test', displayName: 'Njeri' } } });
    expect(await ids.account(made.session.user.id)).toMatchObject({ hasPassword: false });
    expect(await code(ids.signIn('new@shop.test', PASS))).toBe('UNAUTHENTICATED');
    // An account without a password sets one with a reset link, which proves the email.
    expect(await code(ids.changePassword(made.session.user.id, '', 'a password of my own now'))).toBe('CONFLICT');
    await ids.resetPassword(must(await ids.requestPasswordReset('new@shop.test')).token, 'a password of my own now');
    expect(await code(ids.signIn('new@shop.test', 'a password of my own now'))).toBe('OK');

    const ws = await ids.createWorkspace(made.session.user, 'Njeri Traders');
    expect(await ids.workspaces(made.session.user.id)).toEqual([ws]);
    expect(ws.role).toBe('owner');
  });
});
