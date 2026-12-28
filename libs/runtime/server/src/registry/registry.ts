import { compareVersions } from '@ew/shared/contracts';
import { sql, type Expression, type ExpressionBuilder, type SqlBool } from 'kysely';
import { ChangePipeline, MemoryMetadataStore, type ChangeReport } from '@ew/platform/change-pipeline';
import { jsonb, type Database, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import type { Engine } from '@ew/kernel';
import {
  CombinedModuleSource,
  keyIdOf,
  MemoryModuleSource,
  modulePermissions,
  packageModule,
  parsePackage,
  publicKeyOf,
  registryModuleLayers,
  signPackage,
  validateModule,
  verifyPackage,
  type ModulePermissions,
  type ModuleSource,
  type SignedPackage,
} from '@ew/runtime/module-host';
import { DomainError, randomToken, sha256, stableStringify, uuidv7, type Clock } from '@ew/shared/utils';

export type VersionStatus = 'waiting' | 'approved' | 'rejected' | 'pulled';

export interface PublisherInfo {
  readonly id: string;
  readonly name: string;
  readonly verified: boolean;
  /** Staff who vouched for the publisher; two make it verified. */
  readonly endorsements: number;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
  readonly keys: { readonly keyId: string; readonly addedAt: string; readonly revoked: boolean }[];
  readonly members: { readonly id: string; readonly email: string; readonly name: string }[];
}

export interface VersionInfo {
  readonly key: string;
  readonly version: string;
  readonly name: string;
  readonly publisher: string;
  readonly status: VersionStatus;
  readonly digest: string;
  readonly uploadedAt: string;
  readonly reviewedAt: string | null;
  readonly reason: string | null;
  readonly report: ChangeReport;
  readonly permissions: ModulePermissions;
  /** Reviewers' pick, shown first in the catalog. */
  readonly featured: boolean;
  readonly summary: string | null;
  readonly description: string;
  readonly categories: readonly string[];
}

/** A listing the marketplace shows beside a module's manifest. */
export interface Listing {
  readonly label: 'official' | 'verified' | 'community';
  /** Reviewers' picks, shown first. */
  readonly featured: boolean;
  readonly permissions?: ModulePermissions;
  /** Versions withdrawn from the marketplace, with why. */
  readonly withdrawn: Readonly<Record<string, string>>;
}

const CHECK_TENANT = '00000000-0000-7000-8000-00000000c0de';

/** Two different reviewers make a publisher verified (ADR 0031). */
export /** A condition on a version row joined with its module and publisher (aliases v, r, p). */
type VersionFilter = (
  eb: ExpressionBuilder<
    Database & { v: Database['ew.registry_versions']; r: Database['ew.registry_modules']; p: Database['ew.registry_publishers'] },
    'v' | 'r' | 'p'
  >,
) => Expression<SqlBool>;

const ENDORSEMENTS_TO_VERIFY = 2;

/** One component in a diff: its id, type and the name people know it by. */
export interface DiffEntry {
  readonly id: string;
  readonly type: string;
  readonly label: string;
}

/** What changed between a version and the newest approved version before it. */
export interface VersionDiff {
  readonly against: string | null;
  readonly added: DiffEntry[];
  readonly removed: DiffEntry[];
  readonly changed: DiffEntry[];
  /** Components in the version that did not change. */
  readonly unchanged: number;
  /** Model examples the version carries (the checks ran them). */
  readonly examples: number;
  /** Permissions the new version asks for that the old one did not. */
  readonly newPermissions: string[];
}

function permissionLines(p: ModulePermissions): string[] {
  return [
    ...p.objects.map((o) => `adds ${o}`),
    ...p.changes.map((o) => `changes ${o}`),
    ...p.extensions.map(
      (e) => `runs code at ${e.point}${e.object ? ` on ${e.object}` : ''}${e.reads.length ? `, reading ${e.reads.join(', ')}` : ''}`,
    ),
    ...p.requires.map((o) => `needs ${o}`),
    ...p.listens.map((o) => `listens to ${o}`),
    ...p.publishes.map((o) => `publishes ${o}`),
  ];
}

/** Component-level comparison of two layers. */
type LayerItem = { op: string; id: string; type?: string; props?: Record<string, unknown> };

function entryOf(e: LayerItem): DiffEntry {
  const p = e.props ?? {};
  const name = [p['label'], p['labelPlural'], p['name'], p['title']].find((x): x is string => typeof x === 'string');
  return { id: e.id, type: e.type ?? e.id.slice(0, e.id.indexOf(':')), label: name ?? e.id.slice(e.id.indexOf(':') + 1) };
}

/** Component-level comparison of two layers. */
export function diffLayers(
  before: readonly LayerItem[],
  after: readonly LayerItem[],
): Pick<VersionDiff, 'added' | 'removed' | 'changed' | 'unchanged'> {
  const index = (l: readonly LayerItem[]) => new Map(l.map((e) => [`${e.op} ${e.id}`, { e, s: stableStringify(e) }]));
  const a = index(before);
  const b = index(after);
  const added = [...b.entries()].filter(([k]) => !a.has(k)).map(([, v]) => entryOf(v.e));
  const removed = [...a.entries()].filter(([k]) => !b.has(k)).map(([, v]) => entryOf(v.e));
  const changed = [...b.entries()].filter(([k, v]) => a.has(k) && a.get(k)?.s !== v.s).map(([, v]) => entryOf(v.e));
  return { added, removed, changed, unchanged: b.size - added.length - changed.length };
}

/** Model examples in a layer: what the checks run. */
function examplesIn(layer: readonly LayerItem[]): number {
  let n = 0;
  for (const e of layer) {
    const els = e.props?.['elements'];
    if (Array.isArray(els))
      n += els.filter((x) => typeof x === 'object' && x !== null && (x as { kind?: unknown }).kind === 'example').length;
  }
  return n;
}

/**
 * The module registry (ADR 0030): publishers and their keys and tokens, uploads checked by the
 * platform's own checks, the review queue, and the registry's signature on approved versions.
 * It never runs a publisher's code: packages are data and sandboxed WebAssembly.
 */
export class ModuleRegistry {
  constructor(
    private readonly deps: {
      readonly db: TenantDatabase;
      readonly clock: Clock;
      readonly engine: Engine;
      /** The platform's own modules (this repository): trusted, and their keys are reserved. */
      readonly platform: ModuleSource;
      /** Signs approved versions (the console's process only). Without it nothing can be approved. */
      readonly signingKey?: string;
      /** The registry's public key, for processes that install but never approve. */
      readonly publicKey?: string;
    },
  ) {}

  private readonly reviewed: (() => void)[] = [];

  /** Called after a version is approved, rejected or pulled (to refresh what workspaces can install). */
  onReviewed(fn: () => void): void {
    this.reviewed.push(fn);
  }

  /** The registry's tables are platform-wide, outside any workspace. */
  private get q(): Query {
    return this.deps.db.appDb;
  }

  /** The registry's public key, for platforms that install what it signs. */
  publicKey(): string | undefined {
    return this.deps.signingKey === undefined ? this.deps.publicKey : publicKeyOf(this.deps.signingKey);
  }

  // --- People ---------------------------------------------------------------------------------

  private async mustBelong(userId: string, publisherId: string): Promise<void> {
    const r = await this.q
      .selectFrom('ew.registry_publisher_members')
      .select('user_id')
      .where('publisher_id', '=', publisherId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such publisher of yours');
  }

  // --- Publishers (invited: staff make one for its first member) -------------------------------
  // Staff methods take the console's transaction, so its action log entry commits with the change.
  // Who may call them is the console's decision (staff roles, ADR 0031). After the transaction
  // commits, the console calls reviewCommitted() so installers see the change.

  async createPublisher(q: Query, staffId: string, input: { name: string; ownerEmail: string }): Promise<PublisherInfo> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120)
      throw new DomainError('VALIDATION_FAILED', 'A publisher name is 2 to 120 characters', { field: 'name' });
    if (name.toLowerCase() === 'epochweave')
      throw new DomainError('CONFLICT', 'That name is ours: modules by EpochWeave ship with the platform');
    const owner = await q.selectFrom('ew.users').select('id').where('email', '=', input.ownerEmail.trim().toLowerCase()).executeTakeFirst();
    if (!owner) throw new DomainError('NOT_FOUND', 'No account has that email; ask them to sign up first', { field: 'ownerEmail' });
    const id = uuidv7();
    const taken = await q
      .selectFrom('ew.registry_publishers')
      .select('id')
      .where(sql`lower(name)`, '=', name.toLowerCase())
      .executeTakeFirst();
    if (taken) throw new DomainError('CONFLICT', 'A publisher has that name already', { field: 'name' });
    await q.insertInto('ew.registry_publishers').values({ id, name, verified: false, created_by: staffId }).execute();
    await q.insertInto('ew.registry_publisher_members').values({ publisher_id: id, user_id: owner.id }).execute();
    return this.publisher(id, q);
  }

  /** Every publisher, for the console. */
  async publishers(): Promise<PublisherInfo[]> {
    const ids = await this.q.selectFrom('ew.registry_publishers').select('id').orderBy('name').execute();
    return Promise.all(ids.map((r) => this.publisher(r.id)));
  }

  /** A reviewer vouches for a publisher; the second different reviewer makes it verified. */
  async endorse(q: Query, staffId: string, publisherId: string): Promise<PublisherInfo> {
    await this.publisher(publisherId, q);
    const r = await q
      .insertInto('ew.registry_endorsements')
      .values({ publisher_id: publisherId, staff_id: staffId, at: this.deps.clock.now() })
      .onConflict((oc) => oc.doNothing())
      .executeTakeFirst();
    if (r.numInsertedOrUpdatedRows === 0n)
      throw new DomainError('CONFLICT', 'You vouched for this publisher already; another reviewer has to as well');
    await q
      .updateTable('ew.registry_publishers')
      .set((eb) => ({
        verified: eb(
          eb
            .selectFrom('ew.registry_endorsements')
            .select((x) => x.fn.countAll().as('n'))
            .where('publisher_id', '=', publisherId),
          '>=',
          ENDORSEMENTS_TO_VERIFY,
        ).$castTo<boolean>(),
      }))
      .where('id', '=', publisherId)
      .execute();
    return this.publisher(publisherId, q);
  }

  /** Take verification away (endorsements are cleared, so two reviewers have to vouch again). */
  async unverify(q: Query, publisherId: string): Promise<PublisherInfo> {
    await this.publisher(publisherId, q);
    await q.deleteFrom('ew.registry_endorsements').where('publisher_id', '=', publisherId).execute();
    await q.updateTable('ew.registry_publishers').set({ verified: false }).where('id', '=', publisherId).execute();
    return this.publisher(publisherId, q);
  }

  /** A suspended publisher cannot upload; its approved versions stay until pulled. */
  async suspendPublisher(q: Query, publisherId: string, reason: string): Promise<PublisherInfo> {
    const r = await q
      .updateTable('ew.registry_publishers')
      .set({ suspended_at: this.deps.clock.now(), suspended_reason: reason })
      .where('id', '=', publisherId)
      .where('suspended_at', 'is', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'No such publisher, or it is suspended already');
    return this.publisher(publisherId, q);
  }

  async restorePublisher(q: Query, publisherId: string): Promise<PublisherInfo> {
    const r = await q
      .updateTable('ew.registry_publishers')
      .set({ suspended_at: null, suspended_reason: null })
      .where('id', '=', publisherId)
      .where('suspended_at', 'is not', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'No such publisher, or it is not suspended');
    return this.publisher(publisherId, q);
  }

  /** Staff revoke a publisher's key (a leak reported to us). */
  async revokePublisherKey(q: Query, publisherId: string, keyId: string): Promise<void> {
    const r = await this.revokeKeyIn(q, publisherId, keyId);
    if (r === 0n) throw new DomainError('NOT_FOUND', 'No such key, or it is revoked already');
  }

  private async revokeKeyIn(q: Query, publisherId: string, keyId: string): Promise<bigint> {
    const r = await q
      .updateTable('ew.registry_keys')
      .set({ revoked_at: this.deps.clock.now() })
      .where('key_id', '=', keyId)
      .where('publisher_id', '=', publisherId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return r.numUpdatedRows;
  }

  async setFeatured(q: Query, key: string, featured: boolean): Promise<void> {
    let change = q.updateTable('ew.registry_modules').set({ featured }).where('key', '=', key);
    if (featured)
      change = change.where((eb) =>
        eb.exists(eb.selectFrom('ew.registry_versions').select('key').where('key', '=', key).where('status', '=', 'approved')),
      );
    const r = await change.executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'Only a module with an approved version can be featured');
  }

  /** A publisher with its keys and members; inside the caller's transaction when `q` is given. */
  async publisher(id: string, q: Query = this.q): Promise<PublisherInfo> {
    const p = await q
      .selectFrom('ew.registry_publishers as p')
      .select((eb) => [
        'p.id',
        'p.name',
        'p.verified',
        'p.suspended_at',
        'p.suspended_reason',
        eb
          .selectFrom('ew.registry_endorsements as e')
          .select((x) => x.fn.countAll<string>().as('n'))
          .whereRef('e.publisher_id', '=', 'p.id')
          .as('endorsements'),
      ])
      .where('p.id', '=', id)
      .executeTakeFirst();
    if (!p) throw new DomainError('NOT_FOUND', 'No such publisher');
    const keys = (
      await q
        .selectFrom('ew.registry_keys')
        .select(['key_id', 'added_at', 'revoked_at'])
        .where('publisher_id', '=', id)
        .orderBy('added_at')
        .execute()
    ).map((k) => ({ keyId: k.key_id, addedAt: new Date(k.added_at).toISOString(), revoked: k.revoked_at !== null }));
    const members = (
      await q
        .selectFrom('ew.registry_publisher_members as m')
        .innerJoin('ew.users as u', 'u.id', 'm.user_id')
        .select(['u.id', 'u.email', 'u.display_name'])
        .where('m.publisher_id', '=', id)
        .orderBy('u.email')
        .execute()
    ).map((u) => ({ id: u.id, email: u.email, name: u.display_name }));
    return {
      id: p.id,
      name: p.name,
      verified: p.verified,
      endorsements: Number(p.endorsements),
      suspended: p.suspended_at ? { at: new Date(p.suspended_at).toISOString(), reason: p.suspended_reason ?? '' } : null,
      keys,
      members,
    };
  }

  async myPublishers(userId: string): Promise<PublisherInfo[]> {
    const ids = await this.q.selectFrom('ew.registry_publisher_members').select('publisher_id').where('user_id', '=', userId).execute();
    return Promise.all(ids.map((r) => this.publisher(r.publisher_id)));
  }

  async addKey(userId: string, publisherId: string, publicKey: string): Promise<{ keyId: string }> {
    await this.mustBelong(userId, publisherId);
    let keyId: string;
    try {
      keyId = keyIdOf(publicKey);
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'That is not a public key; give the publisher.pub file ew-module keygen made', {
        field: 'publicKey',
      });
    }
    if (!/^-----BEGIN PUBLIC KEY-----/.test(publicKey.trim()))
      throw new DomainError('VALIDATION_FAILED', 'Give the public key, never the private one', { field: 'publicKey' });
    try {
      await this.q
        .insertInto('ew.registry_keys')
        .values({ key_id: keyId, publisher_id: publisherId, public_key: publicKey.trim(), added_by: userId })
        .execute();
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new DomainError('CONFLICT', 'That key is registered already');
      throw e;
    }
    return { keyId };
  }

  async revokeKey(userId: string, publisherId: string, keyId: string): Promise<void> {
    await this.mustBelong(userId, publisherId);
    await this.revokeKeyIn(this.q, publisherId, keyId);
  }

  /** A publishing token for `ew-module publish`, shown once. */
  async createToken(userId: string, publisherId: string, name: string): Promise<{ token: string }> {
    await this.mustBelong(userId, publisherId);
    const token = `ewp_${randomToken(32)}`;
    await this.q
      .insertInto('ew.registry_tokens')
      .values({ token_hash: sha256(token), publisher_id: publisherId, user_id: userId, name: name.trim().slice(0, 80) || 'Publishing' })
      .execute();
    return { token };
  }

  // --- Publishing -----------------------------------------------------------------------------

  /**
   * Take an upload: every check passes, or it is refused with the reasons and nothing is kept.
   * A passing version waits for review.
   */
  async publish(token: string, text: string): Promise<{ key: string; version: string; status: VersionStatus }> {
    const t = await this.q
      .selectFrom('ew.registry_tokens as t')
      .innerJoin('ew.registry_publishers as p', 'p.id', 't.publisher_id')
      .select(['t.publisher_id', 't.user_id', 'p.name', 'p.suspended_at'])
      .where('t.token_hash', '=', sha256(token))
      .where('t.revoked_at', 'is', null)
      .executeTakeFirst();
    if (!t) throw new DomainError('UNAUTHENTICATED', 'That publishing token is not valid');
    if (t.suspended_at !== null) throw new DomainError('FORBIDDEN', 'This publisher is suspended; contact EpochWeave');
    await this.q
      .updateTable('ew.registry_tokens')
      .set({ last_used_at: this.deps.clock.now() })
      .where('token_hash', '=', sha256(token))
      .execute();
    const refuse = (problems: string[]): never => {
      throw new DomainError('VALIDATION_FAILED', 'The package did not pass the checks; nothing was kept', { problems });
    };

    let pkg: SignedPackage;
    try {
      pkg = parsePackage(text);
    } catch (e) {
      return refuse([e instanceof Error ? e.message : String(e)]);
    }
    const keys = await this.q
      .selectFrom('ew.registry_keys')
      .select('public_key')
      .where('publisher_id', '=', t.publisher_id)
      .where('revoked_at', 'is', null)
      .execute();
    const signed = verifyPackage(pkg, { publisher: keys.map((k) => k.public_key) }, ['publisher']);
    if (!signed.ok) refuse(signed.problems);

    const problems: string[] = [];
    const mod = packageModule(pkg);
    let manifest;
    let layer;
    try {
      ({ manifest, layer } = validateModule({ manifest: mod.manifest, layer: mod.layer, hasServer: false }));
    } catch (e) {
      return refuse([e instanceof Error ? e.message : String(e)]);
    }
    if (manifest.tier !== 'partner')
      problems.push('Published modules are partner tier: official and system modules ship with the platform');
    if (manifest.publisher !== t.name)
      problems.push(`The manifest says the publisher is "${manifest.publisher}"; publish it as "${t.name}"`);
    if (manifest.events.publishes.length > 0)
      problems.push('Published modules cannot publish their own events yet; they can listen to the events of modules they require');
    if ((await this.deps.platform.available()).some((m) => m.key === manifest.key))
      problems.push(`The key "${manifest.key}" belongs to a module that ships with the platform; choose another`);
    const owner = await this.q.selectFrom('ew.registry_modules').select('publisher_id').where('key', '=', manifest.key).executeTakeFirst();
    if (owner && owner.publisher_id !== t.publisher_id) problems.push(`The key "${manifest.key}" belongs to another publisher`);
    const versions = (await this.q.selectFrom('ew.registry_versions').select('version').where('key', '=', manifest.key).execute()).map(
      (r) => r.version,
    );
    if (versions.includes(manifest.version))
      problems.push(`Version ${manifest.version} exists already; versions never change, so give a new one`);
    else {
      const highest = [...versions].sort(compareVersions).at(-1);
      if (highest !== undefined && compareVersions(manifest.version, highest) < 0)
        problems.push(`Version ${manifest.version} is lower than ${highest}; a new version goes up`);
    }
    if (problems.length > 0) refuse(problems);

    // The platform's own checks: install it into a throwaway workspace with every check the change
    // pipeline runs (layering, references, types, model examples). Nothing of the publisher's runs.
    const report = await this.check(pkg);
    if (!report.ok) refuse(report.issues.filter((i) => i.severity === 'error').map((i) => i.message));

    const permissions = modulePermissions(manifest, layer);
    if (!owner)
      await this.q
        .insertInto('ew.registry_modules')
        .values({ key: manifest.key, publisher_id: t.publisher_id })
        .onConflict((oc) => oc.column('key').doNothing())
        .execute();
    await this.q
      .insertInto('ew.registry_versions')
      .values({
        key: manifest.key,
        version: manifest.version,
        digest: pkg.digest,
        package: jsonb(pkg),
        status: 'waiting',
        report: jsonb(report),
        permissions: jsonb(permissions),
        uploaded_by: t.user_id,
      })
      .execute();
    return { key: manifest.key, version: manifest.version, status: 'waiting' };
  }

  /** The change pipeline's checks for installing a package into an empty workspace. */
  async check(pkg: SignedPackage): Promise<ChangeReport> {
    const candidate = new MemoryModuleSource([packageModule(pkg)]);
    const source = new CombinedModuleSource([this.deps.platform, this.approvedSource(), candidate]);
    const pipeline = new ChangePipeline({
      store: new MemoryMetadataStore(),
      modules: registryModuleLayers(source),
      engine: this.deps.engine,
      clock: this.deps.clock,
    });
    const m = pkg.package.manifest;
    return pipeline.check(CHECK_TENANT, {
      title: `Check ${m.key} ${m.version}`,
      source: 'module',
      ops: [{ op: 'installModule', module: m.key, version: m.version }],
    });
  }

  async myVersions(userId: string): Promise<VersionInfo[]> {
    return this.versions((eb) =>
      eb(
        'r.publisher_id',
        'in',
        eb.selectFrom('ew.registry_publisher_members as m').select('m.publisher_id').where('m.user_id', '=', userId),
      ),
    );
  }

  private async versions(filter: VersionFilter): Promise<VersionInfo[]> {
    const rows = await this.q
      .selectFrom('ew.registry_versions as v')
      .innerJoin('ew.registry_modules as r', 'r.key', 'v.key')
      .innerJoin('ew.registry_publishers as p', 'p.id', 'r.publisher_id')
      .selectAll('v')
      .select(['p.name as publisher', 'r.featured'])
      .where(filter)
      .orderBy('v.uploaded_at', 'desc')
      .execute();
    return rows.map((r) => {
      const pkg = r.package as unknown as SignedPackage;
      const manifest = pkg.package.manifest;
      return {
        key: r.key,
        version: r.version,
        name: manifest.name,
        publisher: r.publisher,
        status: r.status as VersionStatus,
        digest: r.digest,
        uploadedAt: new Date(r.uploaded_at).toISOString(),
        reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
        reason: r.reason,
        report: r.report as unknown as ChangeReport,
        permissions: r.permissions as unknown as ModulePermissions,
        featured: r.featured,
        summary: manifest.summary ?? null,
        description: manifest.description,
        categories: manifest.categories ?? [],
      };
    });
  }

  // --- Review ---------------------------------------------------------------------------------

  async queue(status: VersionStatus = 'waiting'): Promise<VersionInfo[]> {
    return this.versions((eb) => eb('v.status', '=', status));
  }

  /** Versions of one publisher's modules, newest first. */
  async publisherVersions(publisherId: string): Promise<VersionInfo[]> {
    return this.versions((eb) => eb('r.publisher_id', '=', publisherId));
  }

  /** Compare a version with the newest approved (or pulled) version below it. */
  async diff(key: string, version: string): Promise<VersionDiff> {
    const rows = (
      await this.q
        .selectFrom('ew.registry_versions')
        .select(['version', 'status', 'package', 'permissions'])
        .where('key', '=', key)
        .execute()
    ).map((r) => ({
      version: r.version,
      status: r.status as VersionStatus,
      package: r.package as unknown as SignedPackage,
      permissions: r.permissions as unknown as ModulePermissions,
    }));
    const target = rows.find((r) => r.version === version);
    if (!target) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    const prior = rows
      .filter((r) => (r.status === 'approved' || r.status === 'pulled') && compareVersions(r.version, version) < 0)
      .sort((a, b) => compareVersions(a.version, b.version))
      .at(-1);
    const after = target.package.package.layer as LayerItem[];
    const before = (prior?.package.package.layer ?? []) as LayerItem[];
    const had = new Set(prior ? permissionLines(prior.permissions) : []);
    return {
      against: prior?.version ?? null,
      ...diffLayers(before, after),
      examples: examplesIn(after),
      newPermissions: permissionLines(target.permissions).filter((l) => !had.has(l)),
    };
  }

  private changed(): void {
    for (const fn of this.reviewed) fn();
  }

  private async moveVersion(
    q: Query,
    reviewerId: string,
    key: string,
    version: string,
    from: VersionStatus[],
    to: VersionStatus,
    reason: string | null,
    pkg?: SignedPackage,
  ): Promise<void> {
    const r = await q
      .updateTable('ew.registry_versions')
      .set({ status: to, reason, reviewed_by: reviewerId, reviewed_at: this.deps.clock.now(), ...(pkg ? { package: jsonb(pkg) } : {}) })
      .where('key', '=', key)
      .where('version', '=', version)
      .where('status', 'in', from)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', `${key} ${version} is not ${from.join(' or ')}`);
    // Callers refresh after their transaction commits (see reviewCommitted).
  }

  /** Tell installers that a review committed. */
  reviewCommitted(): void {
    this.changed();
  }

  /** Approve a waiting version: the registry signs it, and it is listed. */
  async approve(q: Query, reviewerId: string, key: string, version: string): Promise<void> {
    if (this.deps.signingKey === undefined)
      throw new DomainError('NOT_CONFIGURED', 'The registry has no signing key (REGISTRY_SIGNING_KEY); nothing can be approved');
    const row = await this.q
      .selectFrom('ew.registry_versions')
      .select('package')
      .where('key', '=', key)
      .where('version', '=', version)
      .executeTakeFirst();
    if (!row) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    const pkg = row.package as unknown as SignedPackage;
    // Checked again now: modules it needs may have changed since the upload.
    const report = await this.check(pkg);
    if (!report.ok)
      throw new DomainError('VALIDATION_FAILED', `${key} ${version} no longer passes the checks`, {
        problems: report.issues.filter((i) => i.severity === 'error').map((i) => i.message),
      });
    await this.moveVersion(q, reviewerId, key, version, ['waiting'], 'approved', null, signPackage(pkg, 'registry', this.deps.signingKey));
  }

  async reject(q: Query, reviewerId: string, key: string, version: string, reason: string): Promise<void> {
    const why = reason.trim();
    if (why === '') throw new DomainError('VALIDATION_FAILED', 'Say why, so the publisher can fix it', { field: 'reason' });
    await this.moveVersion(q, reviewerId, key, version, ['waiting'], 'rejected', why);
  }

  /** Withdraw an approved version: no new installs or upgrades; workspaces that have it are told why. */
  async pull(q: Query, reviewerId: string, key: string, version: string, reason: string): Promise<void> {
    const why = reason.trim();
    if (why === '') throw new DomainError('VALIDATION_FAILED', 'Say why, so workspaces that have it know', { field: 'reason' });
    await this.moveVersion(q, reviewerId, key, version, ['approved'], 'pulled', why);
  }

  // --- What workspaces install from -----------------------------------------------------------

  /** Approved and pulled packages (pulled ones stay loadable for the workspaces that have them). */
  async signedPackages(): Promise<SignedPackage[]> {
    return (await this.q.selectFrom('ew.registry_versions').select('package').where('status', 'in', ['approved', 'pulled']).execute()).map(
      (r) => r.package as unknown as SignedPackage,
    );
  }

  async withdrawn(key: string, version: string): Promise<string | undefined> {
    const r = await this.q
      .selectFrom('ew.registry_versions')
      .select('reason')
      .where('key', '=', key)
      .where('version', '=', version)
      .where('status', '=', 'pulled')
      .executeTakeFirst();
    return r?.reason ?? undefined;
  }

  /** The label and details the marketplace shows for a module. */
  async listings(): Promise<Map<string, Listing>> {
    const rows = await this.q
      .selectFrom('ew.registry_versions as v')
      .innerJoin('ew.registry_modules as r', 'r.key', 'v.key')
      .innerJoin('ew.registry_publishers as p', 'p.id', 'r.publisher_id')
      .select(['v.key', 'v.version', 'v.status', 'v.reason', 'v.permissions', 'p.verified', 'r.featured'])
      .where('v.status', 'in', ['approved', 'pulled'])
      .orderBy('v.uploaded_at')
      .execute();
    const out = new Map<string, Listing>();
    for (const row of rows) {
      const r = { ...row, permissions: row.permissions as unknown as ModulePermissions };
      const prev = out.get(r.key);
      out.set(r.key, {
        label: r.verified ? 'verified' : 'community',
        featured: r.featured,
        permissions: r.status === 'approved' ? r.permissions : (prev?.permissions ?? r.permissions),
        withdrawn: { ...(prev?.withdrawn ?? {}), ...(r.status === 'pulled' ? { [r.version]: r.reason ?? 'withdrawn' } : {}) },
      });
    }
    return out;
  }

  private approvedSource(): ModuleSource {
    // Only what the registry itself approved; checked by digest, not by its own signature here.
    const load = async () => (await this.signedPackages()).filter((p) => verifyPackage(p, {}, []).ok).map(packageModule);
    return {
      available: async () => (await load()).map((p) => validateModule({ manifest: p.manifest, layer: p.layer, hasServer: false }).manifest),
      load: async (key, version) => {
        const p = (await load()).find(
          (x) => (x.manifest as { key: string; version: string }).key === key && (x.manifest as { version: string }).version === version,
        );
        if (!p) throw new Error(`Module ${key}@${version} is not available`);
        return p;
      },
      readFile: async (key, version, file) => {
        const p = (await load()).find(
          (x) => (x.manifest as { key: string; version: string }).key === key && (x.manifest as { version: string }).version === version,
        );
        const bytes = p?.files?.[file];
        if (!bytes) throw new Error(`Module ${key}@${version} has no file ${file}`);
        return bytes;
      },
    };
  }
}
