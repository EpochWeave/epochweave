import type { PoolClient } from 'pg';
import { ChangePipeline, MemoryMetadataStore, type ChangeReport } from '@ew/platform/change-pipeline';
import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Engine } from '@ew/kernel';
import {
  CombinedModuleSource,
  compareVersions,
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
export const ENDORSEMENTS_TO_VERIFY = 2;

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

  private q<R extends object = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: R[]; rowCount: number | null }> {
    return this.deps.db.app.query<R>(sql, params);
  }

  /** The registry's public key, for platforms that install what it signs. */
  publicKey(): string | undefined {
    return this.deps.signingKey === undefined ? this.deps.publicKey : publicKeyOf(this.deps.signingKey);
  }

  // --- People ---------------------------------------------------------------------------------

  private async mustBelong(userId: string, publisherId: string): Promise<void> {
    const r = await this.q('SELECT 1 FROM ew.registry_publisher_members WHERE publisher_id = $1 AND user_id = $2', [publisherId, userId]);
    if ((r.rowCount ?? 0) === 0) throw new DomainError('NOT_FOUND', 'No such publisher of yours');
  }

  // --- Publishers (invited: staff make one for its first member) -------------------------------
  // Staff methods take the console's transaction, so its action log entry commits with the change.
  // Who may call them is the console's decision (staff roles, ADR 0031). After the transaction
  // commits, the console calls reviewCommitted() so installers see the change.

  async createPublisher(c: PoolClient, staffId: string, input: { name: string; ownerEmail: string }): Promise<PublisherInfo> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120)
      throw new DomainError('VALIDATION_FAILED', 'A publisher name is 2 to 120 characters', { field: 'name' });
    if (name.toLowerCase() === 'epochweave')
      throw new DomainError('CONFLICT', 'That name is ours: modules by EpochWeave ship with the platform');
    const owner = (await c.query<{ id: string }>('SELECT id FROM ew.users WHERE email = $1', [input.ownerEmail.trim().toLowerCase()]))
      .rows[0];
    if (!owner) throw new DomainError('NOT_FOUND', 'No account has that email; ask them to sign up first', { field: 'ownerEmail' });
    const id = uuidv7();
    const taken = (await c.query('SELECT 1 FROM ew.registry_publishers WHERE lower(name) = lower($1)', [name])).rowCount ?? 0;
    if (taken > 0) throw new DomainError('CONFLICT', 'A publisher has that name already', { field: 'name' });
    await c.query('INSERT INTO ew.registry_publishers (id, name, verified, created_by) VALUES ($1, $2, false, $3)', [id, name, staffId]);
    await c.query('INSERT INTO ew.registry_publisher_members (publisher_id, user_id) VALUES ($1, $2)', [id, owner.id]);
    return this.publisher(id, c);
  }

  /** Every publisher, for the console. */
  async publishers(): Promise<PublisherInfo[]> {
    const ids = (await this.q<{ id: string }>('SELECT id FROM ew.registry_publishers ORDER BY name')).rows;
    return Promise.all(ids.map((r) => this.publisher(r.id)));
  }

  /** A reviewer vouches for a publisher; the second different reviewer makes it verified. */
  async endorse(c: PoolClient, staffId: string, publisherId: string): Promise<PublisherInfo> {
    await this.publisher(publisherId, c);
    const r = await c.query(
      'INSERT INTO ew.registry_endorsements (publisher_id, staff_id, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [publisherId, staffId, this.deps.clock.now().toISOString()],
    );
    if ((r.rowCount ?? 0) === 0)
      throw new DomainError('CONFLICT', 'You vouched for this publisher already; another reviewer has to as well');
    await c.query(
      `UPDATE ew.registry_publishers SET verified = (SELECT count(*) FROM ew.registry_endorsements WHERE publisher_id = $1) >= $2 WHERE id = $1`,
      [publisherId, ENDORSEMENTS_TO_VERIFY],
    );
    return this.publisher(publisherId, c);
  }

  /** Take verification away (endorsements are cleared, so two reviewers have to vouch again). */
  async unverify(c: PoolClient, publisherId: string): Promise<PublisherInfo> {
    await this.publisher(publisherId, c);
    await c.query('DELETE FROM ew.registry_endorsements WHERE publisher_id = $1', [publisherId]);
    await c.query('UPDATE ew.registry_publishers SET verified = false WHERE id = $1', [publisherId]);
    return this.publisher(publisherId, c);
  }

  /** A suspended publisher cannot upload; its approved versions stay until pulled. */
  async suspendPublisher(c: PoolClient, publisherId: string, reason: string): Promise<PublisherInfo> {
    const r = await c.query(
      'UPDATE ew.registry_publishers SET suspended_at = $2, suspended_reason = $3 WHERE id = $1 AND suspended_at IS NULL',
      [publisherId, this.deps.clock.now().toISOString(), reason],
    );
    if ((r.rowCount ?? 0) === 0) throw new DomainError('CONFLICT', 'No such publisher, or it is suspended already');
    return this.publisher(publisherId, c);
  }

  async restorePublisher(c: PoolClient, publisherId: string): Promise<PublisherInfo> {
    const r = await c.query(
      'UPDATE ew.registry_publishers SET suspended_at = NULL, suspended_reason = NULL WHERE id = $1 AND suspended_at IS NOT NULL',
      [publisherId],
    );
    if ((r.rowCount ?? 0) === 0) throw new DomainError('CONFLICT', 'No such publisher, or it is not suspended');
    return this.publisher(publisherId, c);
  }

  /** Staff revoke a publisher's key (a leak reported to us). */
  async revokePublisherKey(c: PoolClient, publisherId: string, keyId: string): Promise<void> {
    const r = await c.query('UPDATE ew.registry_keys SET revoked_at = $3 WHERE key_id = $1 AND publisher_id = $2 AND revoked_at IS NULL', [
      keyId,
      publisherId,
      this.deps.clock.now().toISOString(),
    ]);
    if ((r.rowCount ?? 0) === 0) throw new DomainError('NOT_FOUND', 'No such key, or it is revoked already');
  }

  async setFeatured(c: PoolClient, key: string, featured: boolean): Promise<void> {
    const r = await c.query(
      `UPDATE ew.registry_modules SET featured = $2 WHERE key = $1
         AND ($2 = false OR EXISTS (SELECT 1 FROM ew.registry_versions WHERE key = $1 AND status = 'approved'))`,
      [key, featured],
    );
    if ((r.rowCount ?? 0) === 0) throw new DomainError('CONFLICT', 'Only a module with an approved version can be featured');
  }

  async publisher(id: string, c?: PoolClient): Promise<PublisherInfo> {
    const run = <R extends object>(sql: string, params: unknown[]) => (c ? c.query<R>(sql, params) : this.q<R>(sql, params));
    const p = (
      await run<{
        id: string;
        name: string;
        verified: boolean;
        suspended_at: Date | null;
        suspended_reason: string | null;
        endorsements: string;
      }>(
        `SELECT id, name, verified, suspended_at, suspended_reason,
           (SELECT count(*) FROM ew.registry_endorsements e WHERE e.publisher_id = p.id) AS endorsements
         FROM ew.registry_publishers p WHERE id = $1`,
        [id],
      )
    ).rows[0];
    if (!p) throw new DomainError('NOT_FOUND', 'No such publisher');
    const keys = (
      await run<{ key_id: string; added_at: Date; revoked_at: Date | null }>(
        'SELECT key_id, added_at, revoked_at FROM ew.registry_keys WHERE publisher_id = $1 ORDER BY added_at',
        [id],
      )
    ).rows.map((k) => ({ keyId: k.key_id, addedAt: new Date(k.added_at).toISOString(), revoked: k.revoked_at !== null }));
    const members = (
      await run<{ id: string; email: string; display_name: string }>(
        'SELECT u.id, u.email, u.display_name FROM ew.registry_publisher_members m JOIN ew.users u ON u.id = m.user_id WHERE m.publisher_id = $1 ORDER BY u.email',
        [id],
      )
    ).rows.map((u) => ({ id: u.id, email: u.email, name: u.display_name }));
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
    const ids = (
      await this.q<{ publisher_id: string }>('SELECT publisher_id FROM ew.registry_publisher_members WHERE user_id = $1', [userId])
    ).rows;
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
      await this.q('INSERT INTO ew.registry_keys (key_id, publisher_id, public_key, added_by) VALUES ($1, $2, $3, $4)', [
        keyId,
        publisherId,
        publicKey.trim(),
        userId,
      ]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new DomainError('CONFLICT', 'That key is registered already');
      throw e;
    }
    return { keyId };
  }

  async revokeKey(userId: string, publisherId: string, keyId: string): Promise<void> {
    await this.mustBelong(userId, publisherId);
    await this.q('UPDATE ew.registry_keys SET revoked_at = $3 WHERE key_id = $1 AND publisher_id = $2 AND revoked_at IS NULL', [
      keyId,
      publisherId,
      this.deps.clock.now().toISOString(),
    ]);
  }

  /** A publishing token for `ew-module publish`, shown once. */
  async createToken(userId: string, publisherId: string, name: string): Promise<{ token: string }> {
    await this.mustBelong(userId, publisherId);
    const token = `ewp_${randomToken(32)}`;
    await this.q('INSERT INTO ew.registry_tokens (token_hash, publisher_id, user_id, name) VALUES ($1, $2, $3, $4)', [
      sha256(token),
      publisherId,
      userId,
      name.trim().slice(0, 80) || 'Publishing',
    ]);
    return { token };
  }

  // --- Publishing -----------------------------------------------------------------------------

  /**
   * Take an upload: every check passes, or it is refused with the reasons and nothing is kept.
   * A passing version waits for review.
   */
  async publish(token: string, text: string): Promise<{ key: string; version: string; status: VersionStatus }> {
    const t = (
      await this.q<{ publisher_id: string; user_id: string; name: string; suspended_at: Date | null }>(
        'SELECT t.publisher_id, t.user_id, p.name, p.suspended_at FROM ew.registry_tokens t JOIN ew.registry_publishers p ON p.id = t.publisher_id WHERE t.token_hash = $1 AND t.revoked_at IS NULL',
        [sha256(token)],
      )
    ).rows[0];
    if (!t) throw new DomainError('UNAUTHENTICATED', 'That publishing token is not valid');
    if (t.suspended_at !== null) throw new DomainError('FORBIDDEN', 'This publisher is suspended; contact EpochWeave');
    await this.q('UPDATE ew.registry_tokens SET last_used_at = $2 WHERE token_hash = $1', [
      sha256(token),
      this.deps.clock.now().toISOString(),
    ]);
    const refuse = (problems: string[]): never => {
      throw new DomainError('VALIDATION_FAILED', 'The package did not pass the checks; nothing was kept', { problems });
    };

    let pkg: SignedPackage;
    try {
      pkg = parsePackage(text);
    } catch (e) {
      return refuse([e instanceof Error ? e.message : String(e)]);
    }
    const keys = (
      await this.q<{ public_key: string }>('SELECT public_key FROM ew.registry_keys WHERE publisher_id = $1 AND revoked_at IS NULL', [
        t.publisher_id,
      ])
    ).rows;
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
    const owner = (await this.q<{ publisher_id: string }>('SELECT publisher_id FROM ew.registry_modules WHERE key = $1', [manifest.key]))
      .rows[0];
    if (owner && owner.publisher_id !== t.publisher_id) problems.push(`The key "${manifest.key}" belongs to another publisher`);
    const versions = (
      await this.q<{ version: string }>('SELECT version FROM ew.registry_versions WHERE key = $1', [manifest.key])
    ).rows.map((r) => r.version);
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
      await this.q('INSERT INTO ew.registry_modules (key, publisher_id) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [
        manifest.key,
        t.publisher_id,
      ]);
    await this.q(
      'INSERT INTO ew.registry_versions (key, version, digest, package, status, report, permissions, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [
        manifest.key,
        manifest.version,
        pkg.digest,
        JSON.stringify(pkg),
        'waiting',
        JSON.stringify(report),
        JSON.stringify(permissions),
        t.user_id,
      ],
    );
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
    return this.versions(
      'v.key IN (SELECT r.key FROM ew.registry_modules r JOIN ew.registry_publisher_members m ON m.publisher_id = r.publisher_id WHERE m.user_id = $1)',
      [userId],
    );
  }

  private async versions(where: string, params: unknown[]): Promise<VersionInfo[]> {
    const rows = (
      await this.q<{
        key: string;
        version: string;
        digest: string;
        package: SignedPackage;
        status: VersionStatus;
        report: ChangeReport;
        permissions: ModulePermissions;
        uploaded_at: Date;
        reviewed_at: Date | null;
        reason: string | null;
        publisher: string;
        featured: boolean;
      }>(
        `SELECT v.*, p.name AS publisher, r.featured FROM ew.registry_versions v JOIN ew.registry_modules r ON r.key = v.key JOIN ew.registry_publishers p ON p.id = r.publisher_id WHERE ${where} ORDER BY v.uploaded_at DESC`,
        params,
      )
    ).rows;
    return rows.map((r) => ({
      key: r.key,
      version: r.version,
      name: r.package.package.manifest.name,
      publisher: r.publisher,
      status: r.status,
      digest: r.digest,
      uploadedAt: new Date(r.uploaded_at).toISOString(),
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
      reason: r.reason,
      report: r.report,
      permissions: r.permissions,
      featured: r.featured,
      summary: r.package.package.manifest.summary ?? null,
      description: r.package.package.manifest.description,
      categories: r.package.package.manifest.categories ?? [],
    }));
  }

  // --- Review ---------------------------------------------------------------------------------

  async queue(status: VersionStatus = 'waiting'): Promise<VersionInfo[]> {
    return this.versions('v.status = $1', [status]);
  }

  /** Versions of one publisher's modules, newest first. */
  async publisherVersions(publisherId: string): Promise<VersionInfo[]> {
    return this.versions('r.publisher_id = $1', [publisherId]);
  }

  /** Compare a version with the newest approved (or pulled) version below it. */
  async diff(key: string, version: string): Promise<VersionDiff> {
    const rows = (
      await this.q<{ version: string; status: VersionStatus; package: SignedPackage; permissions: ModulePermissions }>(
        'SELECT version, status, package, permissions FROM ew.registry_versions WHERE key = $1',
        [key],
      )
    ).rows;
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
    c: PoolClient,
    reviewerId: string,
    key: string,
    version: string,
    from: VersionStatus[],
    to: VersionStatus,
    reason: string | null,
    pkg?: SignedPackage,
  ): Promise<void> {
    const r = await c.query(
      `UPDATE ew.registry_versions SET status = $4, reason = $5, reviewed_by = $6, reviewed_at = $7${pkg ? ', package = $8' : ''}
        WHERE key = $1 AND version = $2 AND status = ANY($3)`,
      [key, version, from, to, reason, reviewerId, this.deps.clock.now().toISOString(), ...(pkg ? [JSON.stringify(pkg)] : [])],
    );
    if ((r.rowCount ?? 0) === 0) throw new DomainError('CONFLICT', `${key} ${version} is not ${from.join(' or ')}`);
    // Callers refresh after their transaction commits (see reviewCommitted).
  }

  /** Tell installers that a review committed. */
  reviewCommitted(): void {
    this.changed();
  }

  /** Approve a waiting version: the registry signs it, and it is listed. */
  async approve(c: PoolClient, reviewerId: string, key: string, version: string): Promise<void> {
    if (this.deps.signingKey === undefined)
      throw new DomainError('NOT_CONFIGURED', 'The registry has no signing key (REGISTRY_SIGNING_KEY); nothing can be approved');
    const row = (
      await this.q<{ package: SignedPackage; status: VersionStatus }>(
        'SELECT package, status FROM ew.registry_versions WHERE key = $1 AND version = $2',
        [key, version],
      )
    ).rows[0];
    if (!row) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    // Checked again now: modules it needs may have changed since the upload.
    const report = await this.check(row.package);
    if (!report.ok)
      throw new DomainError('VALIDATION_FAILED', `${key} ${version} no longer passes the checks`, {
        problems: report.issues.filter((i) => i.severity === 'error').map((i) => i.message),
      });
    await this.moveVersion(
      c,
      reviewerId,
      key,
      version,
      ['waiting'],
      'approved',
      null,
      signPackage(row.package, 'registry', this.deps.signingKey),
    );
  }

  async reject(c: PoolClient, reviewerId: string, key: string, version: string, reason: string): Promise<void> {
    const why = reason.trim();
    if (why === '') throw new DomainError('VALIDATION_FAILED', 'Say why, so the publisher can fix it', { field: 'reason' });
    await this.moveVersion(c, reviewerId, key, version, ['waiting'], 'rejected', why);
  }

  /** Withdraw an approved version: no new installs or upgrades; workspaces that have it are told why. */
  async pull(c: PoolClient, reviewerId: string, key: string, version: string, reason: string): Promise<void> {
    const why = reason.trim();
    if (why === '') throw new DomainError('VALIDATION_FAILED', 'Say why, so workspaces that have it know', { field: 'reason' });
    await this.moveVersion(c, reviewerId, key, version, ['approved'], 'pulled', why);
  }

  // --- What workspaces install from -----------------------------------------------------------

  /** Approved and pulled packages (pulled ones stay loadable for the workspaces that have them). */
  async signedPackages(): Promise<SignedPackage[]> {
    return (
      await this.q<{ package: SignedPackage }>("SELECT package FROM ew.registry_versions WHERE status IN ('approved', 'pulled')")
    ).rows.map((r) => r.package);
  }

  async withdrawn(key: string, version: string): Promise<string | undefined> {
    return (
      (
        await this.q<{ reason: string | null }>(
          "SELECT reason FROM ew.registry_versions WHERE key = $1 AND version = $2 AND status = 'pulled'",
          [key, version],
        )
      ).rows[0]?.reason ?? undefined
    );
  }

  /** The label and details the marketplace shows for a module. */
  async listings(): Promise<Map<string, Listing>> {
    const rows = (
      await this.q<{
        key: string;
        version: string;
        status: VersionStatus;
        reason: string | null;
        permissions: ModulePermissions;
        verified: boolean;
        featured: boolean;
      }>(
        `SELECT v.key, v.version, v.status, v.reason, v.permissions, p.verified, r.featured FROM ew.registry_versions v
           JOIN ew.registry_modules r ON r.key = v.key JOIN ew.registry_publishers p ON p.id = r.publisher_id
          WHERE v.status IN ('approved', 'pulled') ORDER BY v.uploaded_at`,
      )
    ).rows;
    const out = new Map<string, Listing>();
    for (const r of rows) {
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
