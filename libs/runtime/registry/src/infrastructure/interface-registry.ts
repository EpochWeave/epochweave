import { jsonb, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import {
  digestOf,
  parseInterfacePackage,
  publicKeyOf,
  signPackage,
  verifyPackage,
  type SignedInterfacePackage,
} from '@ew/runtime/module-host';
import { compareVersions, type InterfaceManifest } from '@ew/shared/contracts';
import { DomainError, sha256, type Clock } from '@ew/shared/utils';

export type InterfaceVersionStatus = 'waiting' | 'approved' | 'rejected' | 'pulled';

/** An interface workspaces can use: its newest approved version. */
export interface PublishedInterface {
  readonly manifest: InterfaceManifest;
  readonly publisher: string;
  readonly label: 'verified' | 'community';
}

export interface InterfaceVersionInfo {
  readonly key: string;
  readonly version: string;
  readonly status: InterfaceVersionStatus;
  readonly digest: string;
  readonly publisher: string;
  readonly bytes: number;
  readonly uploadedAt: string;
  readonly manifest: InterfaceManifest;
}

/**
 * The interface registry (ADR 0051): developers' signed uploads, review by staff, and the registry's
 * signature on what workspaces use. It keeps and hands out code; it never runs any.
 */
export class InterfaceRegistry {
  constructor(
    private readonly deps: {
      readonly db: TenantDatabase;
      readonly clock: Clock;
      /** Signs approved versions (the console's process only). */
      readonly signingKey?: string;
      readonly publicKey?: string;
    },
  ) {}

  private get q(): Query {
    return this.deps.db.appDb;
  }

  private trusted(pkg: SignedInterfacePackage): boolean {
    const key = this.deps.signingKey === undefined ? this.deps.publicKey : publicKeyOf(this.deps.signingKey);
    return key !== undefined && verifyPackage(pkg, { registry: [key] }, ['registry']).ok;
  }

  /** What workspaces can start using: the newest approved version of each, by name. */
  async published(): Promise<PublishedInterface[]> {
    const rows = await this.q
      .selectFrom('ew.registry_interface_versions as v')
      .innerJoin('ew.registry_interfaces as i', 'i.key', 'v.key')
      .innerJoin('ew.registry_publishers as p', 'p.id', 'i.publisher_id')
      .select(['v.key', 'v.version', 'v.package', 'p.name as publisher', 'p.verified'])
      .where('v.status', '=', 'approved')
      .execute();
    const newest = new Map<string, PublishedInterface>();
    for (const r of [...rows].sort((a, b) => compareVersions(b.version, a.version))) {
      const pkg = r.package as unknown as SignedInterfacePackage;
      if (newest.has(r.key) || !this.trusted(pkg)) continue;
      newest.set(r.key, { manifest: pkg.package.manifest, publisher: r.publisher, label: r.verified ? 'verified' : 'community' });
    }
    return [...newest.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }

  /** One version as signed by the registry. A pulled version still serves the screens that use it. */
  async load(key: string, version: string): Promise<SignedInterfacePackage['package']> {
    const row = await this.q
      .selectFrom('ew.registry_interface_versions')
      .select('package')
      .where('key', '=', key)
      .where('version', '=', version)
      .where('status', 'in', ['approved', 'pulled'])
      .executeTakeFirst();
    const pkg = row?.package as unknown as SignedInterfacePackage | undefined;
    if (!pkg || !this.trusted(pkg)) throw new DomainError('NOT_FOUND', `There is no interface ${key} ${version}`);
    return pkg.package;
  }

  /** Versions in a state, oldest first (the review queue). */
  async queue(status: InterfaceVersionStatus): Promise<InterfaceVersionInfo[]> {
    const rows = await this.q
      .selectFrom('ew.registry_interface_versions as v')
      .innerJoin('ew.registry_interfaces as i', 'i.key', 'v.key')
      .innerJoin('ew.registry_publishers as p', 'p.id', 'i.publisher_id')
      .select(['v.key', 'v.version', 'v.digest', 'v.package', 'v.uploaded_at', 'p.name as publisher'])
      .where('v.status', '=', status)
      .orderBy('v.uploaded_at')
      .execute();
    return rows.map((r) => {
      const { manifest, script, styles } = (r.package as unknown as SignedInterfacePackage).package;
      return {
        key: r.key,
        version: r.version,
        status,
        digest: r.digest,
        publisher: r.publisher,
        uploadedAt: new Date(r.uploaded_at).toISOString(),
        bytes: script.length + styles.length,
        manifest,
      };
    });
  }

  private async move(
    q: Query,
    staffId: string,
    at: { key: string; version: string },
    from: InterfaceVersionStatus,
    to: InterfaceVersionStatus,
    reason: string | null,
    pkg?: SignedInterfacePackage,
  ): Promise<void> {
    const r = await q
      .updateTable('ew.registry_interface_versions')
      .set({ status: to, reason, reviewed_by: staffId, reviewed_at: this.deps.clock.now(), ...(pkg ? { package: jsonb(pkg) } : {}) })
      .where('key', '=', at.key)
      .where('version', '=', at.version)
      .where('status', '=', from)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', `${at.key} ${at.version} is not ${from}`);
  }

  /** Approve an upload: the registry signs it and workspaces can use it. */
  async approve(q: Query, staffId: string, key: string, version: string): Promise<void> {
    if (this.deps.signingKey === undefined)
      throw new DomainError('NOT_CONFIGURED', 'The registry has no signing key (REGISTRY_SIGNING_KEY); nothing can be published');
    const row = await q
      .selectFrom('ew.registry_interface_versions')
      .select('package')
      .where('key', '=', key)
      .where('version', '=', version)
      .executeTakeFirst();
    if (!row) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    const pkg = row.package as unknown as SignedInterfacePackage;
    if (digestOf(pkg.package) !== pkg.digest) throw new DomainError('CONFLICT', 'The package changed after it was uploaded');
    await this.move(q, staffId, { key, version }, 'waiting', 'approved', null, signPackage(pkg, 'registry', this.deps.signingKey));
  }

  async reject(q: Query, staffId: string, key: string, version: string, reason: string): Promise<void> {
    await this.move(q, staffId, { key, version }, 'waiting', 'rejected', reason);
  }

  /** Withdraw a version: offered to nobody new; screens that use it keep working. */
  async pull(q: Query, staffId: string, key: string, version: string, reason: string): Promise<void> {
    await this.move(q, staffId, { key, version }, 'approved', 'pulled', reason);
  }

  /** A publisher's upload, with their token and signed with one of their keys. It waits for review. */
  async publish(token: string, text: string): Promise<{ key: string; version: string; status: InterfaceVersionStatus }> {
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
    let pkg: SignedInterfacePackage;
    try {
      pkg = parseInterfacePackage(text);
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
    const { key, version } = pkg.package.manifest;
    const owner = await this.q.selectFrom('ew.registry_interfaces').select('publisher_id').where('key', '=', key).executeTakeFirst();
    if (owner && owner.publisher_id !== t.publisher_id) refuse([`The key "${key}" belongs to another publisher`]);
    const versions = await this.q.selectFrom('ew.registry_interface_versions').select('version').where('key', '=', key).execute();
    const highest = versions
      .map((r) => r.version)
      .sort(compareVersions)
      .at(-1);
    if (highest !== undefined && compareVersions(version, highest) <= 0)
      refuse([`Version ${version} must be higher than ${highest}; versions never change`]);
    if (!owner)
      await this.q
        .insertInto('ew.registry_interfaces')
        .values({ key, publisher_id: t.publisher_id })
        .onConflict((oc) => oc.column('key').doNothing())
        .execute();
    await this.q
      .insertInto('ew.registry_interface_versions')
      .values({
        key,
        version,
        digest: pkg.digest,
        package: jsonb(pkg),
        status: 'waiting',
        uploaded_by_user: t.user_id,
        uploaded_at: this.deps.clock.now(),
      })
      .execute();
    return { key, version, status: 'waiting' };
  }
}
