import type { SecretBox } from '@ew/platform/secrets';
import {
  checkConnectorDefinition,
  type ConnectorEngine,
  type OAuthApp,
  type PublishedConnector,
  type PublishedConnectors,
  type TrialRun,
  type TrialSettings,
} from '@ew/platform/connections';
import { jsonb, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import {
  digestOf,
  packConnector,
  parseConnectorPackage,
  publicKeyOf,
  signPackage,
  verifyPackage,
  type SignedConnectorPackage,
} from '@ew/runtime/module-host';
import { compareVersions, connectorDefinitionSchema, type ConnectorDefinition } from '@ew/shared/contracts';
import { DomainError, sha256, type Clock } from '@ew/shared/utils';

export type ConnectorVersionStatus = 'draft' | 'waiting' | 'approved' | 'rejected' | 'pulled';

/** The last test of a version, and whether it ran on what the version holds now. */
export interface ConnectorTest {
  readonly ok: boolean;
  readonly detail: string;
  readonly at: string;
  readonly by: string;
  readonly current: boolean;
}

export interface ConnectorVersionInfo {
  readonly key: string;
  readonly version: string;
  readonly status: ConnectorVersionStatus;
  readonly digest: string;
  readonly publisher: string;
  readonly uploadedAt: string;
  readonly updatedAt: string;
  readonly reviewedAt: string | null;
  readonly reason: string | null;
  readonly test: ConnectorTest | null;
  readonly definition: ConnectorDefinition;
}

/** One connector in the console's list: its newest version and what it needs. */
export interface ConnectorListing {
  readonly key: string;
  readonly name: string;
  readonly summary: string;
  readonly category: string;
  readonly logo?: string;
  readonly accent?: string;
  readonly publisher: string;
  readonly official: boolean;
  readonly featured: boolean;
  /** The newest version offered to workspaces. */
  readonly published: string | null;
  readonly newest: { readonly version: string; readonly status: ConnectorVersionStatus };
  readonly signIn: string;
  readonly oauthApp: { readonly clientId: string; readonly updatedAt: string } | null;
}

const OFFICIAL = 'EpochWeave';
/** A stored definition with today's defaults filled in (packages signed before a field existed lack it). */
function filled(d: ConnectorDefinition): ConnectorDefinition {
  const r = connectorDefinitionSchema.safeParse(d);
  return r.success ? r.data : d;
}
const appContext = (key: string): string => `platform/connector-app/${key}`;
/** How long workspaces trust the list of published connectors before reading it again. */
const CACHE_MS = 5000;

interface VersionRow {
  key: string;
  version: string;
  digest: string;
  package: unknown;
  status: string;
  uploaded_at: Date | string;
  updated_at: Date | string;
  reviewed_at: Date | string | null;
  reason: string | null;
  tested_digest: string | null;
  tested_at: Date | string | null;
  test_result: unknown;
  tester: string | null;
  publisher: string | null;
}

const iso = (d: Date | string): string => new Date(d).toISOString();

/**
 * The connector registry (ADR 0039): staff drafts and developers' signed uploads, tests run in the
 * console, review, and the registry's signature on what reaches workspaces. Also the platform's
 * OAuth apps, sealed. It never runs code from a connector: definitions are declared requests.
 */
export class ConnectorRegistry {
  private cache: { at: number; latest: PublishedConnector[] } | undefined;

  constructor(
    private readonly deps: {
      readonly db: TenantDatabase;
      readonly clock: Clock;
      /** Runs trials (no storage, through the network guard). */
      readonly engine: ConnectorEngine;
      /** Seals OAuth app secrets. Without it apps cannot be set. */
      readonly box?: SecretBox;
      /** Signs published versions (the console's process only). */
      readonly signingKey?: string;
      /** The registry's public key, for processes that only read what it signed. */
      readonly publicKey?: string;
    },
  ) {}

  private get q(): Query {
    return this.deps.db.appDb;
  }

  /** Staff views read staff names, which only the owner role may see. */
  private get staffQ(): Query {
    return this.deps.db.systemDb;
  }

  private publicKey(): string | undefined {
    return this.deps.signingKey === undefined ? this.deps.publicKey : publicKeyOf(this.deps.signingKey);
  }

  /** Read the published list again on next use (after a review or publish committed). */
  changed(): void {
    this.cache = undefined;
  }

  // --- What workspaces connect --------------------------------------------------------------

  /** Published connectors, as workspaces see them: approved versions the registry's key signed. */
  published(): PublishedConnectors {
    return {
      latest: () => this.latest(),
      version: async (key, version) => {
        const row = await this.q
          .selectFrom('ew.registry_connector_versions')
          .select('package')
          .where('key', '=', key)
          .where('version', '=', version)
          .where('status', 'in', ['approved', 'pulled'])
          .executeTakeFirst();
        const pkg = row?.package as unknown as SignedConnectorPackage | undefined;
        return pkg && this.trusted(pkg) ? filled(pkg.package.definition) : undefined;
      },
    };
  }

  private trusted(pkg: SignedConnectorPackage): boolean {
    const key = this.publicKey();
    return key !== undefined && verifyPackage(pkg, { registry: [key] }, ['registry']).ok;
  }

  private async latest(): Promise<PublishedConnector[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.latest;
    const rows = await this.q
      .selectFrom('ew.registry_connector_versions as v')
      .innerJoin('ew.registry_connectors as c', 'c.key', 'v.key')
      .leftJoin('ew.registry_publishers as p', 'p.id', 'c.publisher_id')
      .select(['v.key', 'v.version', 'v.package', 'c.featured', 'p.name as publisher', 'p.verified'])
      .where('v.status', '=', 'approved')
      .execute();
    const newest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const cur = newest.get(r.key);
      if (!cur || compareVersions(r.version, cur.version) > 0) newest.set(r.key, r);
    }
    const latest: PublishedConnector[] = [];
    for (const r of [...newest.values()].sort((a, b) => a.key.localeCompare(b.key))) {
      const pkg = r.package as unknown as SignedConnectorPackage;
      if (!this.trusted(pkg)) continue;
      latest.push({
        definition: filled(pkg.package.definition),
        label: r.publisher === null ? 'official' : r.verified === true ? 'verified' : 'community',
        publisher: r.publisher ?? OFFICIAL,
        featured: r.featured,
      });
    }
    this.cache = { at: Date.now(), latest };
    return latest;
  }

  // --- OAuth apps ---------------------------------------------------------------------------

  /** The platform's OAuth app for a connector, secret opened (for the runtime only). */
  async oauthApp(key: string): Promise<OAuthApp | undefined> {
    const r = await this.q.selectFrom('ew.connector_oauth_apps').selectAll().where('connector', '=', key).executeTakeFirst();
    if (!r || !this.deps.box) return undefined;
    return { clientId: r.client_id, clientSecret: this.deps.box.open(r.client_secret, appContext(key)) };
  }

  /** Set the platform's OAuth app; without a new secret the stored one stays. */
  async setOauthApp(q: Query, staffId: string, key: string, clientId: string, clientSecret?: string): Promise<void> {
    if (!this.deps.box) throw new DomainError('NOT_CONFIGURED', 'OAuth apps need SECRETS_KEYS to be configured');
    await this.mustExist(key);
    const id = clientId.trim();
    if (id === '' || id.length > 500) throw new DomainError('VALIDATION_FAILED', 'Give the client ID', { field: 'clientId' });
    const now = this.deps.clock.now();
    const cur = await q.selectFrom('ew.connector_oauth_apps').select('client_secret').where('connector', '=', key).executeTakeFirst();
    const secret =
      clientSecret !== undefined && clientSecret !== '' ? this.deps.box.seal(clientSecret, appContext(key)) : cur?.client_secret;
    if (secret === undefined) throw new DomainError('VALIDATION_FAILED', 'Give the client secret', { field: 'clientSecret' });
    await q
      .insertInto('ew.connector_oauth_apps')
      .values({ connector: key, client_id: id, client_secret: secret, updated_at: now, updated_by: staffId })
      .onConflict((oc) =>
        oc.column('connector').doUpdateSet({ client_id: id, client_secret: secret, updated_at: now, updated_by: staffId }),
      )
      .execute();
  }

  async removeOauthApp(q: Query, key: string): Promise<void> {
    const r = await q.deleteFrom('ew.connector_oauth_apps').where('connector', '=', key).executeTakeFirst();
    if (r.numDeletedRows === 0n) throw new DomainError('NOT_FOUND', `${key} has no OAuth app`);
  }

  // --- Reading ------------------------------------------------------------------------------

  private versionQuery() {
    return this.staffQ
      .selectFrom('ew.registry_connector_versions as v')
      .innerJoin('ew.registry_connectors as c', 'c.key', 'v.key')
      .leftJoin('ew.registry_publishers as p', 'p.id', 'c.publisher_id')
      .leftJoin('ew.staff as s', 's.id', 'v.tested_by')
      .select([
        'v.key',
        'v.version',
        'v.digest',
        'v.package',
        'v.status',
        'v.uploaded_at',
        'v.updated_at',
        'v.reviewed_at',
        'v.reason',
        'v.tested_digest',
        'v.tested_at',
        'v.test_result',
        's.name as tester',
        'p.name as publisher',
      ]);
  }

  private info(r: VersionRow): ConnectorVersionInfo {
    const pkg = r.package as SignedConnectorPackage;
    const result = r.test_result as { ok: boolean; detail: string } | null;
    return {
      key: r.key,
      version: r.version,
      status: r.status as ConnectorVersionStatus,
      digest: r.digest,
      publisher: r.publisher ?? OFFICIAL,
      uploadedAt: iso(r.uploaded_at),
      updatedAt: iso(r.updated_at),
      reviewedAt: r.reviewed_at ? iso(r.reviewed_at) : null,
      reason: r.reason,
      test:
        result && r.tested_at
          ? { ok: result.ok, detail: result.detail, at: iso(r.tested_at), by: r.tester ?? 'staff', current: r.tested_digest === r.digest }
          : null,
      definition: filled(pkg.package.definition),
    };
  }

  /** Every version of a connector, newest first. */
  async versions(key: string): Promise<ConnectorVersionInfo[]> {
    const rows = await this.versionQuery().where('v.key', '=', key).execute();
    return rows.map((r) => this.info(r)).sort((a, b) => compareVersions(b.version, a.version));
  }

  async version(key: string, version: string): Promise<ConnectorVersionInfo> {
    const r = await this.versionQuery().where('v.key', '=', key).where('v.version', '=', version).executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    return this.info(r);
  }

  /** Versions in a state, newest upload first (the review queue). */
  async queue(status: ConnectorVersionStatus): Promise<ConnectorVersionInfo[]> {
    const rows = await this.versionQuery().where('v.status', '=', status).orderBy('v.uploaded_at', 'desc').execute();
    return rows.map((r) => this.info(r));
  }

  /** Every connector, with its newest version and whether its OAuth app is set. */
  async list(): Promise<ConnectorListing[]> {
    const connectors = await this.staffQ
      .selectFrom('ew.registry_connectors as c')
      .leftJoin('ew.registry_publishers as p', 'p.id', 'c.publisher_id')
      .leftJoin('ew.connector_oauth_apps as a', 'a.connector', 'c.key')
      .select(['c.key', 'c.featured', 'p.name as publisher', 'a.client_id', 'a.updated_at as app_at'])
      .orderBy('c.key')
      .execute();
    const all = await this.versionQuery().execute();
    return connectors.flatMap((c) => {
      const versions = all.filter((v) => v.key === c.key).sort((a, b) => compareVersions(b.version, a.version));
      const newest = versions[0];
      if (!newest) return [];
      const d = (newest.package as unknown as SignedConnectorPackage).package.definition;
      const published = versions.find((v) => v.status === 'approved')?.version ?? null;
      return [
        {
          key: c.key,
          name: d.name,
          summary: d.summary,
          category: d.category,
          ...(d.logo !== undefined ? { logo: d.logo } : {}),
          ...(d.accent !== undefined ? { accent: d.accent } : {}),
          publisher: c.publisher ?? OFFICIAL,
          official: c.publisher === null,
          featured: c.featured,
          published,
          newest: { version: newest.version, status: newest.status as ConnectorVersionStatus },
          signIn: d.auth.type,
          oauthApp: c.client_id !== null && c.app_at !== null ? { clientId: c.client_id, updatedAt: iso(c.app_at) } : null,
        },
      ];
    });
  }

  private async mustExist(key: string): Promise<void> {
    const r = await this.q.selectFrom('ew.registry_connectors').select('key').where('key', '=', key).executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', `There is no connector ${key}`);
  }

  // --- Staff drafts --------------------------------------------------------------------------

  /**
   * Save a staff draft of an EpochWeave connector: a new version above every reviewed one, or
   * the same draft changed (which clears its test). Returns the draft.
   */
  async saveDraft(q: Query, staffId: string | null, definition: unknown): Promise<ConnectorVersionInfo> {
    let pkg: SignedConnectorPackage;
    try {
      pkg = packConnector(definition);
    } catch (e) {
      const issues = checkConnectorDefinition(definition).issues;
      throw new DomainError('VALIDATION_FAILED', e instanceof Error ? e.message.slice(0, 300) : 'The connector does not check', { issues });
    }
    const d = pkg.package.definition;
    const owner = await q.selectFrom('ew.registry_connectors').select('publisher_id').where('key', '=', d.key).executeTakeFirst();
    if (owner && owner.publisher_id !== null)
      throw new DomainError('CONFLICT', `${d.key} belongs to a marketplace publisher; choose another key`);
    const rows = await q.selectFrom('ew.registry_connector_versions').select(['version', 'status']).where('key', '=', d.key).execute();
    const same = rows.find((r) => r.version === d.version);
    if (same && same.status !== 'draft')
      throw new DomainError('CONFLICT', `Version ${d.version} is ${same.status}; versions never change, so give a new one`);
    const highest = rows
      .filter((r) => r.status !== 'draft')
      .map((r) => r.version)
      .sort(compareVersions)
      .at(-1);
    if (!same && highest !== undefined && compareVersions(d.version, highest) <= 0)
      throw new DomainError('VALIDATION_FAILED', `Version ${d.version} must be higher than ${highest}`, { field: 'version' });
    const now = this.deps.clock.now();
    if (!owner) await q.insertInto('ew.registry_connectors').values({ key: d.key, publisher_id: null }).execute();
    if (same)
      await q
        .updateTable('ew.registry_connector_versions')
        .set({ digest: pkg.digest, package: jsonb(pkg), updated_at: now, uploaded_by_staff: staffId })
        .where('key', '=', d.key)
        .where('version', '=', d.version)
        .execute();
    else
      await q
        .insertInto('ew.registry_connector_versions')
        .values({
          key: d.key,
          version: d.version,
          digest: pkg.digest,
          package: jsonb(pkg),
          status: 'draft',
          uploaded_by_staff: staffId,
          uploaded_at: now,
          updated_at: now,
        })
        .execute();
    return { ...(await this.versionIn(q, d.key, d.version)) };
  }

  private async versionIn(q: Query, key: string, version: string): Promise<ConnectorVersionInfo> {
    const r = await q
      .selectFrom('ew.registry_connector_versions as v')
      .innerJoin('ew.registry_connectors as c', 'c.key', 'v.key')
      .leftJoin('ew.registry_publishers as p', 'p.id', 'c.publisher_id')
      .leftJoin('ew.staff as s', 's.id', 'v.tested_by')
      .select([
        'v.key',
        'v.version',
        'v.digest',
        'v.package',
        'v.status',
        'v.uploaded_at',
        'v.updated_at',
        'v.reviewed_at',
        'v.reason',
        'v.tested_digest',
        'v.tested_at',
        'v.test_result',
        's.name as tester',
        'p.name as publisher',
      ])
      .where('v.key', '=', key)
      .where('v.version', '=', version)
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    return this.info(r);
  }

  /** Delete a draft that was never published. */
  /**
   * Add the connector library to the console as drafts (ADR 0042). A key is added once; a key the
   * registry already has is only recorded. An untouched draft that was added follows its library
   * file when the file changes; drafts staff edited or deleted, and published keys, are left alone.
   * Returns the keys added or refreshed.
   */
  async seedLibrary(definitions: readonly unknown[]): Promise<{ added: string[]; refreshed: string[] }> {
    const added: string[] = [];
    const refreshed: string[] = [];
    for (const definition of definitions) {
      const pkg = packConnector(definition);
      const d = pkg.package.definition;
      await this.deps.db.systemTx(async (q) => {
        const now = this.deps.clock.now();
        const seeded = await q
          .selectFrom('ew.registry_library_seeded')
          .select('digest')
          .where('key', '=', d.key)
          .forUpdate()
          .executeTakeFirst();
        const versions = await q
          .selectFrom('ew.registry_connector_versions')
          .select(['version', 'status', 'digest', 'uploaded_by_staff'])
          .where('key', '=', d.key)
          .execute();
        const owner = await q.selectFrom('ew.registry_connectors').select('publisher_id').where('key', '=', d.key).executeTakeFirst();
        if (!seeded) {
          if (!owner) {
            await this.saveDraft(q, null, definition);
            added.push(d.key);
          }
          await q.insertInto('ew.registry_library_seeded').values({ key: d.key, digest: pkg.digest, seeded_at: now }).execute();
          return;
        }
        if (seeded.digest === pkg.digest) return;
        const only = versions.length === 1 ? versions[0] : undefined;
        const untouched = only !== undefined && only.status === 'draft' && only.digest === seeded.digest && only.uploaded_by_staff === null;
        if (!untouched || (owner && owner.publisher_id !== null)) return;
        if (only.version !== d.version) await this.deleteDraft(q, d.key, only.version);
        await this.saveDraft(q, null, definition);
        await q.updateTable('ew.registry_library_seeded').set({ digest: pkg.digest, seeded_at: now }).where('key', '=', d.key).execute();
        refreshed.push(d.key);
      });
    }
    if (added.length > 0 || refreshed.length > 0) this.changed();
    return { added, refreshed };
  }

  async deleteDraft(q: Query, key: string, version: string): Promise<void> {
    const r = await q
      .deleteFrom('ew.registry_connector_versions')
      .where('key', '=', key)
      .where('version', '=', version)
      .where('status', '=', 'draft')
      .executeTakeFirst();
    if (r.numDeletedRows === 0n) throw new DomainError('CONFLICT', `${key} ${version} is not a draft`);
    const left = await q.selectFrom('ew.registry_connector_versions').select('version').where('key', '=', key).executeTakeFirst();
    if (!left) await q.deleteFrom('ew.registry_connectors').where('key', '=', key).execute();
  }

  // --- Tests ---------------------------------------------------------------------------------

  /**
   * Try a version against the real service with values typed for this run, and keep the result
   * (only the result) on the version, tied to the digest it ran on.
   */
  async test(
    q: Query,
    staffId: string,
    key: string,
    version: string,
    settings: TrialSettings,
    run: TrialRun,
  ): Promise<{ ok: boolean; detail: string; status?: number; data?: unknown }> {
    const v = await this.versionIn(q, key, version);
    if (v.status === 'rejected' || v.status === 'pulled') throw new DomainError('CONFLICT', `${key} ${version} is ${v.status}`);
    const result = await this.deps.engine.trial(v.definition, settings, run);
    // Only a run of the whole test, or of an action, counts; a passing action run is enough.
    await q
      .updateTable('ew.registry_connector_versions')
      .set({
        tested_digest: v.digest,
        tested_at: this.deps.clock.now(),
        tested_by: staffId,
        test_result: jsonb({ ok: result.ok, detail: result.detail.slice(0, 500), run: run.kind === 'test' ? 'test' : run.action }),
      })
      .where('key', '=', key)
      .where('version', '=', version)
      .execute();
    return result;
  }

  private async passed(q: Query, key: string, version: string): Promise<SignedConnectorPackage> {
    const r = await q
      .selectFrom('ew.registry_connector_versions')
      .select(['package', 'digest', 'tested_digest', 'test_result'])
      .where('key', '=', key)
      .where('version', '=', version)
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    const result = r.test_result as { ok?: boolean } | null;
    if (r.tested_digest !== r.digest || result?.ok !== true)
      throw new DomainError('VALIDATION_FAILED', `Test ${key} ${version} and see it pass before it goes to workspaces`);
    return r.package as unknown as SignedConnectorPackage;
  }

  private sign(pkg: SignedConnectorPackage): SignedConnectorPackage {
    if (this.deps.signingKey === undefined)
      throw new DomainError('NOT_CONFIGURED', 'The registry has no signing key (REGISTRY_SIGNING_KEY); nothing can be published');
    if (digestOf(pkg.package) !== pkg.digest) throw new DomainError('CONFLICT', 'The package changed after it was tested');
    return signPackage(pkg, 'registry', this.deps.signingKey);
  }

  private async move(
    q: Query,
    staffId: string,
    key: string,
    version: string,
    from: ConnectorVersionStatus,
    to: ConnectorVersionStatus,
    reason: string | null,
    pkg?: SignedConnectorPackage,
  ): Promise<void> {
    const r = await q
      .updateTable('ew.registry_connector_versions')
      .set({
        status: to,
        reason,
        reviewed_by: staffId,
        reviewed_at: this.deps.clock.now(),
        ...(pkg ? { package: jsonb(pkg) } : {}),
      })
      .where('key', '=', key)
      .where('version', '=', version)
      .where('status', '=', from)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', `${key} ${version} is not ${from}`);
  }

  /** Publish a staff draft that passed its test: the registry signs it and workspaces can connect it. */
  async publishDraft(q: Query, staffId: string, key: string, version: string): Promise<void> {
    const pkg = await this.passed(q, key, version);
    await this.move(q, staffId, key, version, 'draft', 'approved', null, this.sign(pkg));
  }

  /** Approve a developer's upload that passed its test. */
  async approve(q: Query, staffId: string, key: string, version: string): Promise<void> {
    const pkg = await this.passed(q, key, version);
    await this.move(q, staffId, key, version, 'waiting', 'approved', null, this.sign(pkg));
  }

  async reject(q: Query, staffId: string, key: string, version: string, reason: string): Promise<void> {
    await this.move(q, staffId, key, version, 'waiting', 'rejected', reason);
  }

  /** Withdraw a published version: offered to nobody new; connections that use it keep working. */
  async pull(q: Query, staffId: string, key: string, version: string, reason: string): Promise<void> {
    await this.move(q, staffId, key, version, 'approved', 'pulled', reason);
  }

  async setFeatured(q: Query, key: string, featured: boolean): Promise<void> {
    const r = await q.updateTable('ew.registry_connectors').set({ featured }).where('key', '=', key).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('NOT_FOUND', `There is no connector ${key}`);
  }

  // --- Developers ----------------------------------------------------------------------------

  /**
   * A publisher's upload (their publishing token, a package signed with one of their keys). Every
   * check passes or nothing is kept; a passing version waits for staff to test and review it.
   */
  async publish(token: string, text: string): Promise<{ key: string; version: string; status: ConnectorVersionStatus }> {
    const t = await this.q
      .selectFrom('ew.registry_tokens as t')
      .innerJoin('ew.registry_publishers as p', 'p.id', 't.publisher_id')
      .select(['t.publisher_id', 't.user_id', 'p.suspended_at'])
      .where('t.token_hash', '=', sha256(token))
      .where('t.revoked_at', 'is', null)
      .executeTakeFirst();
    if (!t) throw new DomainError('UNAUTHENTICATED', 'That publishing token is not valid');
    if (t.suspended_at !== null) throw new DomainError('FORBIDDEN', 'This publisher is suspended; contact EpochWeave');
    const refuse = (problems: string[]): never => {
      throw new DomainError('VALIDATION_FAILED', 'The package did not pass the checks; nothing was kept', { problems });
    };
    let pkg: SignedConnectorPackage;
    try {
      pkg = parseConnectorPackage(text);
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
    const d = pkg.package.definition;
    const problems: string[] = [];
    const owner = await this.q.selectFrom('ew.registry_connectors').select('publisher_id').where('key', '=', d.key).executeTakeFirst();
    if (owner && owner.publisher_id !== t.publisher_id) problems.push(`The key "${d.key}" belongs to another publisher`);
    const versions = (await this.q.selectFrom('ew.registry_connector_versions').select('version').where('key', '=', d.key).execute()).map(
      (r) => r.version,
    );
    if (versions.includes(d.version)) problems.push(`Version ${d.version} exists already; versions never change, so give a new one`);
    else {
      const highest = [...versions].sort(compareVersions).at(-1);
      if (highest !== undefined && compareVersions(d.version, highest) < 0)
        problems.push(`Version ${d.version} is lower than ${highest}; a new version goes up`);
    }
    if (problems.length > 0) refuse(problems);
    const now = this.deps.clock.now();
    if (!owner)
      await this.q
        .insertInto('ew.registry_connectors')
        .values({ key: d.key, publisher_id: t.publisher_id })
        .onConflict((oc) => oc.column('key').doNothing())
        .execute();
    await this.q
      .insertInto('ew.registry_connector_versions')
      .values({
        key: d.key,
        version: d.version,
        digest: pkg.digest,
        package: jsonb(pkg),
        status: 'waiting',
        uploaded_by_user: t.user_id,
        uploaded_at: now,
        updated_at: now,
      })
      .execute();
    return { key: d.key, version: d.version, status: 'waiting' };
  }
}
