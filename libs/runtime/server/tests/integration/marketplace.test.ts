/**
 * The module marketplace end to end (ADR 0030) on real Postgres, OpenFGA and the engine: an invited
 * publisher signs and uploads a module, the registry checks it, a staff reviewer approves it in the
 * operator console (ADR 0031), a workspace installs it; refusals for every broken upload; a pulled
 * version and a rejected one; what changed between versions; verified publishers; suspension.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { generateSigningKey, packModule, signPackage, type ModulePackage } from '@ew/runtime/module-host';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { TestStaff } from './staff-helpers';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-25T08:00:00Z'));
const registryKey = generateSigningKey();
const devKey = generateSigningKey();
let t: TestDatabase;
let p: Platform;
let staff: TestStaff;
let owner: StaffActor;
let reviewer: StaffActor;
let second: StaffActor;
let support: StaffActor;
let dev: string;
let shop: { tenant: string; owner: string };
let token: string;

const ctx = (tenantId: string, id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId, actor, access: p.access.for(tenantId, actor) };
};
const run = <T = unknown>(tenantId: string, as: string, command: string, input: unknown = {}) =>
  p.bus.execute(ctx(tenantId, as), command, input) as Promise<T>;
async function refusal(x: Promise<unknown>): Promise<{ code?: string; message?: string; problems: string[] }> {
  try {
    await x;
    return { problems: [] };
  } catch (e) {
    const err = e as { code?: string; message?: string; details?: { problems?: string[] } };
    return { code: err.code, message: err.message, problems: err.details?.problems ?? [] };
  }
}

/** A small module by Acme Tools: a note with a word count worked out by a model. */
const notes = (version: string, over: Partial<Record<string, unknown>> = {}, extra: unknown[] = []): ModulePackage => ({
  manifest: {
    key: 'acme-notes',
    name: 'Acme Notes',
    version,
    tier: 'partner',
    description: 'Notes with a word count',
    summary: 'Notes for the team',
    publisher: 'Acme Tools',
    categories: ['tools'],
    ...over,
  },
  layer: [
    {
      op: 'define',
      id: 'object:acmenotes.note',
      type: 'object',
      props: { key: 'acmenotes.note', labelSingular: 'Note', labelPlural: 'Notes', titleField: 'title' },
    },
    {
      op: 'define',
      id: 'field:acmenotes.note.title',
      type: 'field',
      props: { object: 'acmenotes.note', key: 'title', type: 'text', label: 'Title', required: true },
    },
    {
      op: 'define',
      id: 'field:acmenotes.note.pages',
      type: 'field',
      props: { object: 'acmenotes.note', key: 'pages', type: 'integer', label: 'Pages' },
    },
    {
      op: 'define',
      id: 'field:acmenotes.note.sheets',
      type: 'field',
      props: { object: 'acmenotes.note', key: 'sheets', type: 'integer', label: 'Sheets' },
    },
    {
      op: 'define',
      id: 'model:acmenotes.sheets',
      type: 'model',
      props: {
        name: 'Sheets',
        object: 'acmenotes.note',
        purpose: 'calculation',
        on: 'save',
        elements: [
          { id: 'pages', kind: 'input', name: 'pages', type: 'number' },
          { id: 'sheets', kind: 'value', name: 'sheets', formula: 'IF(ISBLANK(pages), NULL, ROUND((pages + 1) / 2, 1, "down"))' },
          {
            id: 'ex',
            kind: 'example',
            name: 'Five pages print on three sheets',
            asOf: '2026-12-01',
            input: { pages: 5 },
            expect: { sheets: 3 },
          },
        ],
      },
    },
    ...extra,
  ] as never,
});
const upload = (mod: ModulePackage, key = devKey.privateKey) =>
  JSON.stringify(
    signPackage(
      packModule(mod, () => new Uint8Array()),
      'publisher',
      key,
    ),
  );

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
      storeName: `ew-market-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    registrySigningKey: registryKey.privateKey,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
  });
  staff = new TestStaff(p, clock);
  owner = await staff.owner();
  reviewer = await staff.invite(owner, 'reviewer@epochweave.test', ['reviewer']);
  second = await staff.invite(owner, 'second@epochweave.test', ['reviewer']);
  support = await staff.invite(owner, 'support@epochweave.test', ['support']);
  const d = await p.identity.signUp({ email: 'dev@acme.test', password: PASS, displayName: 'Dev', workspaceName: 'Acme' });
  dev = d.session.user.id;
  const s = await p.identity.signUp({ email: 'owner@shop.test', password: PASS, displayName: 'Shop owner', workspaceName: 'Shop' });
  shop = { tenant: s.tenantId, owner: s.session.user.id };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('the module marketplace', () => {
  it('a reviewer invites a publisher; its member registers a key and gets a publishing token', async () => {
    const invite = (as: StaffActor, name: string) =>
      p.console.invitePublisher(as, { name, ownerEmail: 'dev@acme.test', reason: 'Asked to publish' });
    expect((await refusal(invite(support, 'Acme Tools'))).code).toBe('FORBIDDEN');
    expect((await refusal(invite(reviewer, 'EpochWeave'))).code).toBe('CONFLICT');
    const pub = await invite(reviewer, 'Acme Tools');
    expect(pub).toMatchObject({ name: 'Acme Tools', verified: false, members: [{ email: 'dev@acme.test' }] });
    expect((await refusal(p.marketplace.addKey(dev, pub.id, devKey.privateKey))).message).toMatch(/public key/);
    expect(await p.marketplace.addKey(dev, pub.id, devKey.publicKey)).toEqual({ keyId: devKey.keyId });
    expect((await refusal(p.marketplace.addKey(shop.owner, pub.id, devKey.publicKey))).code).toBe('NOT_FOUND');
    expect((await p.console.log(owner, { action: 'publisher.invite' }))[0]).toMatchObject({
      staffName: 'reviewer',
      reason: 'Asked to publish',
    });
    token = (await p.marketplace.createToken(dev, pub.id, 'Laptop')).token;
    expect(token).toMatch(/^ewp_/);
  });

  it('refuses broken uploads with their reasons, and keeps nothing', async () => {
    const stranger = generateSigningKey();
    const cases: [string, string, RegExp][] = [
      ['a wrong key', upload(notes('1.0.0'), stranger.privateKey), /not trusted/],
      [
        'a changed package',
        JSON.stringify({ ...JSON.parse(upload(notes('1.0.0'))), digest: `sha256:${'0'.repeat(64)}` }),
        /changed after it was signed/,
      ],
      ['the official tier', upload(notes('1.0.0', { tier: 'official' })), /partner tier/],
      ['another publisher’s name', upload(notes('1.0.0', { publisher: 'Someone Else' })), /publish it as "Acme Tools"/],
      [
        'a platform module’s key',
        JSON.stringify(
          signPackage(
            packModule({ manifest: { ...(notes('1.0.0').manifest as object), key: 'accounting' }, layer: [] }, () => new Uint8Array()),
            'publisher',
            devKey.privateKey,
          ),
        ),
        /ships with the platform/,
      ],
      [
        'a model whose example fails',
        upload(
          notes('1.0.0', {}, [
            {
              op: 'define',
              id: 'model:acmenotes.wrong',
              type: 'model',
              props: {
                name: 'Wrong',
                object: 'acmenotes.note',
                purpose: 'calculation',
                on: 'save',
                elements: [
                  { id: 'pages', kind: 'input', name: 'pages', type: 'number' },
                  { id: 'sheets', kind: 'value', name: 'sheets', formula: 'pages' },
                  { id: 'ex', kind: 'example', name: 'Wrong on purpose', asOf: '2026-12-01', input: { pages: 4 }, expect: { sheets: 9 } },
                ],
              },
            },
          ]),
        ),
        /./,
      ],
    ];
    for (const [what, text, reason] of cases) {
      const r = await refusal(p.marketplace.publish(token, text));
      expect(r.code, what).toBe('VALIDATION_FAILED');
      expect(r.problems.join('\n'), what).toMatch(reason);
    }
    expect((await refusal(p.marketplace.publish('ewp_made_up', upload(notes('1.0.0'))))).code).toBe('UNAUTHENTICATED');
    expect(await p.marketplace.myVersions(dev)).toEqual([]);
  });

  it('takes a good upload for review; versions never repeat or go down', async () => {
    const first = await refusal(p.marketplace.publish(token, upload(notes('1.0.0'))));
    expect(first.problems).toEqual([]);
    expect((await refusal(p.marketplace.publish(token, upload(notes('1.0.0'))))).problems.join()).toMatch(/exists already/);
    expect((await p.marketplace.myVersions(dev)).map((v) => [v.version, v.status])).toEqual([['1.0.0', 'waiting']]);
    // Waiting versions are not on offer.
    const offer = await run<{ modules: { key: string }[] }>(shop.tenant, shop.owner, 'modules.available');
    expect(offer.modules.map((m) => m.key)).not.toContain('acme-notes');
    // The reviewer sees what it may do.
    const [waiting] = await p.console.queue(reviewer);
    expect(waiting).toMatchObject({ verified: false, change: { against: null, added: 5, changed: 0, removed: 0 } });
    expect(waiting?.permissions).toMatchObject({ objects: ['acmenotes.note'], changes: [], extensions: [] });
    expect(waiting?.report.ok).toBe(true);
    expect((await refusal(p.console.queue(support))).code).toBe('FORBIDDEN');
    const detail = await p.console.version(reviewer, 'acme-notes', '1.0.0');
    expect(detail.diff).toMatchObject({ against: null, removed: [], changed: [], newPermissions: ['adds acmenotes.note'] });
    expect(detail.diff.added.map((e) => e.id)).toContain('model:acmenotes.sheets');
    expect(detail.diff.added.find((e) => e.id === 'model:acmenotes.sheets')).toEqual({
      id: 'model:acmenotes.sheets',
      type: 'model',
      label: 'Sheets',
    });
    expect(detail.diff.examples).toBe(1);
  });

  it('once approved and signed, a workspace installs it and its rules run', async () => {
    expect((await refusal(p.console.approve(support, 'acme-notes', '1.0.0', 'Looks fine to me'))).code).toBe('FORBIDDEN');
    expect((await refusal(p.console.approve(reviewer, 'acme-notes', '1.0.0', 'ok'))).code).toBe('VALIDATION_FAILED');
    await p.console.approve(reviewer, 'acme-notes', '1.0.0', 'Checked the model and the fields');
    const offer = await run<{ modules: { key: string; label: string; categories: string[]; latest: string; permissions: unknown }[] }>(
      shop.tenant,
      shop.owner,
      'modules.available',
    );
    const listed = offer.modules.find((m) => m.key === 'acme-notes');
    expect(listed).toMatchObject({
      label: 'community',
      categories: ['tools'],
      latest: '1.0.0',
      permissions: { objects: ['acmenotes.note'] },
    });
    // Our own modules are labelled official.
    expect(offer.modules.find((m) => m.key === 'accounting')?.label).toBe('official');
    await run(shop.tenant, shop.owner, 'metadata.apply', {
      expectedVersion: 0,
      changeSet: { title: 'Install Acme Notes', source: 'user', ops: [{ op: 'installModule', module: 'acme-notes', version: '1.0.0' }] },
    });
    const note = await run<{ values: Record<string, unknown> }>(shop.tenant, shop.owner, 'records.create', {
      object: 'acmenotes.note',
      values: { title: 'Plan', pages: 5 },
    });
    expect(note.values['sheets']).toBe('3');
  });

  it('a pulled version cannot be installed again; the workspace that has it keeps working and is told why', async () => {
    const extra = {
      op: 'define',
      id: 'field:acmenotes.note.tags',
      type: 'field',
      props: { object: 'acmenotes.note', key: 'tags', type: 'text', label: 'Tags' },
    };
    await p.marketplace.publish(token, upload(notes('1.1.0', {}, [extra])));
    // What changed since 1.0.0 is shown to the reviewer.
    expect((await p.console.version(reviewer, 'acme-notes', '1.1.0')).diff).toMatchObject({
      against: '1.0.0',
      added: [{ id: 'field:acmenotes.note.tags', type: 'field', label: 'Tags' }],
      removed: [],
      changed: [],
      unchanged: 5,
      newPermissions: [],
    });
    await p.console.approve(reviewer, 'acme-notes', '1.1.0', 'One more text field');
    // Pulling needs a fresh code from the reviewer's authenticator.
    expect((await refusal(p.console.pull(reviewer, 'acme-notes', '1.0.0', 'Loses notes when the title is long', '000000'))).code).toBe(
      'VALIDATION_FAILED',
    );
    await p.console.pull(reviewer, 'acme-notes', '1.0.0', 'Loses notes when the title is long', staff.code(reviewer));
    const offer = await run<{ modules: { key: string; latest: string; withdrawn: Record<string, string> }[] }>(
      shop.tenant,
      shop.owner,
      'modules.available',
    );
    expect(offer.modules.find((m) => m.key === 'acme-notes')).toMatchObject({
      latest: '1.1.0',
      withdrawn: { '1.0.0': 'Loses notes when the title is long' },
    });
    expect((await run<{ records: unknown[] }>(shop.tenant, shop.owner, 'records.list', { object: 'acmenotes.note' })).records).toHaveLength(
      1,
    );
    // A new workspace cannot install the pulled one.
    const other = await p.identity.signUp({ email: 'other@shop.test', password: PASS, displayName: 'Other', workspaceName: 'Other' });
    await p.access.flush();
    const e = await refusal(
      run(other.tenantId, other.session.user.id, 'metadata.apply', {
        expectedVersion: 0,
        changeSet: { title: 'Install', source: 'user', ops: [{ op: 'installModule', module: 'acme-notes', version: '1.0.0' }] },
      }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(await p.marketplace.withdrawn('acme-notes', '1.0.0'))).toContain('Loses notes');
  });

  it('a rejected version tells the publisher why, and is never offered', async () => {
    await p.marketplace.publish(token, upload(notes('1.2.0')));
    expect((await refusal(p.console.reject(reviewer, 'acme-notes', '1.2.0', ' '))).code).toBe('VALIDATION_FAILED');
    await p.console.reject(reviewer, 'acme-notes', '1.2.0', 'The summary promises sync it does not do');
    const mine = await p.marketplace.myVersions(dev);
    expect(mine.find((v) => v.version === '1.2.0')).toMatchObject({
      status: 'rejected',
      reason: 'The summary promises sync it does not do',
    });
    const offer = await run<{ modules: { key: string; versions: string[] }[] }>(shop.tenant, shop.owner, 'modules.available');
    expect(offer.modules.find((m) => m.key === 'acme-notes')?.versions).toEqual(['1.1.0', '1.0.0']);
    expect((await refusal(p.console.approve(reviewer, 'acme-notes', '1.2.0', 'Changed my mind'))).code).toBe('CONFLICT');
  });

  it('two different reviewers make a publisher verified; featured modules are marked', async () => {
    const [pub] = await p.console.publishers(reviewer);
    if (!pub) throw new Error('no publisher');
    await p.console.endorse(reviewer, pub.id, 'Known company, checked them');
    expect((await refusal(p.console.endorse(reviewer, pub.id, 'Once more from me'))).code).toBe('CONFLICT');
    expect((await p.console.publisher(reviewer, pub.id)).publisher).toMatchObject({ verified: false, endorsements: 1 });
    await p.console.endorse(second, pub.id, 'Agree, checked their site');
    expect((await p.console.publisher(reviewer, pub.id)).publisher).toMatchObject({ verified: true, endorsements: 2 });
    await p.console.feature(reviewer, 'acme-notes', true, 'Good example for new users');
    const offer = await run<{ modules: { key: string; label: string; featured: boolean }[] }>(shop.tenant, shop.owner, 'modules.available');
    expect(offer.modules.find((m) => m.key === 'acme-notes')).toMatchObject({ label: 'verified', featured: true });
  });

  it('a suspended publisher cannot upload; a revoked key stops signing', async () => {
    const [pub] = await p.console.publishers(reviewer);
    if (!pub) throw new Error('no publisher');
    await p.console.suspendPublisher(reviewer, pub.id, 'Reported for spam modules', staff.code(reviewer));
    expect((await refusal(p.marketplace.publish(token, upload(notes('1.3.0'))))).code).toBe('FORBIDDEN');
    await p.console.restorePublisher(reviewer, pub.id, 'Report was wrong');
    await p.console.revokeKey(reviewer, pub.id, devKey.keyId, 'The key leaked in a public repo', staff.code(reviewer));
    expect((await refusal(p.marketplace.publish(token, upload(notes('1.3.0'))))).problems.join()).toMatch(/not trusted/);
    const actions = (await p.console.log(owner, { targetId: pub.id })).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['publisher.suspend', 'publisher.restore', 'publisher.revokeKey', 'publisher.endorse']));
    expect(await p.console.verifyLog(owner)).toMatchObject({ ok: true });
  });

  it('nothing the registry did not sign is ever installed', async () => {
    // A row changed in the database without the registry's signature is ignored.
    await t.db.owner.query(
      "UPDATE ew.registry_versions SET package = jsonb_set(package, '{signatures}', '[]') WHERE key = 'acme-notes' AND version = '1.1.0'",
    );
    await new Promise((r) => setTimeout(r, 5100));
    const offer = await run<{ modules: { key: string; versions: string[] }[] }>(shop.tenant, shop.owner, 'modules.available');
    expect(offer.modules.find((m) => m.key === 'acme-notes')?.versions).toEqual(['1.0.0']);
  }, 20_000);
});
