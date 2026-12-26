import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import type { Actor, ConnectorDefinition } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';
import { checkConnectorDefinition } from '../domain/connector-check';

export type ConnectorSource = 'platform' | 'workspace';

/** Who stands behind a published connector. */
export type ConnectorLabel = 'official' | 'verified' | 'community';

/** A published connector: its newest offered version, and who published it. */
export interface PublishedConnector {
  readonly definition: ConnectorDefinition;
  readonly label: ConnectorLabel;
  readonly publisher: string;
  readonly featured: boolean;
}

/**
 * Where published connectors come from (ADR 0039): the connector registry, and for installs
 * without a console the `connectors/` folder.
 */
export interface PublishedConnectors {
  /** The newest approved version of every connector. */
  latest(): Promise<readonly PublishedConnector[]>;
  /** One version that may be used (approved, or pulled but kept for connections that have it). */
  version(key: string, version: string): Promise<ConnectorDefinition | undefined>;
}

/** A connector as offered to a workspace. */
export interface AvailableConnector {
  readonly source: ConnectorSource;
  readonly definition: ConnectorDefinition;
  /** Workspace connectors: the stored version, for optimistic saves. */
  readonly version?: number;
  readonly updatedAt?: string;
  /** OAuth connectors: whether the platform has its own app for it (otherwise the workspace brings one). */
  readonly platformApp: boolean;
  /** Published connectors: who stands behind it. */
  readonly label?: ConnectorLabel;
  readonly publisher?: string;
  readonly featured?: boolean;
}

/** Published connectors from JSON files; a file that does not check stops the process at start. */
export function loadConnectorDir(dir: string): ConnectorDefinition[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files.sort().map((f) => {
    const r = checkConnectorDefinition(JSON.parse(readFileSync(join(dir, f), 'utf8')));
    if (!r.definition) throw new Error(`Connector ${f} does not check: ${r.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
    return r.definition;
  });
}

/** Connectors from a folder, as official published ones: for installs without a console. */
export function folderConnectors(definitions: readonly ConnectorDefinition[]): PublishedConnectors {
  return {
    latest: () =>
      Promise.resolve(definitions.map((d) => ({ definition: d, label: 'official' as const, publisher: 'EpochWeave', featured: false }))),
    version: (key, version) => Promise.resolve(definitions.find((d) => d.key === key && d.version === version)),
  };
}

/** Several sources together; the first that has a key wins. */
export function combinedConnectors(sources: readonly PublishedConnectors[]): PublishedConnectors {
  return {
    latest: async () => {
      const seen = new Set<string>();
      const out: PublishedConnector[] = [];
      for (const s of sources)
        for (const c of await s.latest()) {
          if (seen.has(c.definition.key)) continue;
          seen.add(c.definition.key);
          out.push(c);
        }
      return out;
    },
    version: async (key, version) => {
      for (const s of sources) {
        const d = await s.version(key, version);
        if (d) return d;
      }
      return undefined;
    },
  };
}

/**
 * Published connectors and each workspace's own connectors (`ew.connectors`). Workspace keys may
 * not take a published key, so a key names one connector.
 */
export class ConnectorStore {
  private readonly clock: Clock;

  constructor(
    private readonly db: TenantDatabase,
    private readonly published: PublishedConnectors,
    private readonly platformApp: (key: string) => Promise<boolean> = () => Promise.resolve(false),
    clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async list(tenantId: string): Promise<AvailableConnector[]> {
    const own = await this.db.tx(tenantId, (q) => q.selectFrom('ew.connectors').selectAll().orderBy('key').execute());
    const published = await this.published.latest();
    return [
      ...(await Promise.all(
        published.map(async (p) => ({
          source: 'platform' as const,
          definition: p.definition,
          platformApp: await this.platformApp(p.definition.key),
          label: p.label,
          publisher: p.publisher,
          featured: p.featured,
        })),
      )),
      ...own.map((r) => ({
        source: 'workspace' as const,
        definition: r.definition as unknown as ConnectorDefinition,
        version: r.version,
        updatedAt: new Date(r.updated_at).toISOString(),
        platformApp: false,
      })),
    ];
  }

  /**
   * One connector. A published one at `version` when given (the version a connection uses), else
   * its newest; `latest` is the newest published version.
   */
  async get(
    tenantId: string,
    source: ConnectorSource,
    key: string,
    version?: string,
  ): Promise<AvailableConnector & { readonly latest?: string }> {
    if (source === 'platform') {
      const newest = (await this.published.latest()).find((c) => c.definition.key === key);
      const pinned =
        version !== undefined && version !== newest?.definition.version ? await this.published.version(key, version) : undefined;
      const d = pinned ?? newest?.definition;
      if (!d) throw new DomainError('NOT_FOUND', `There is no connector ${key}`);
      return {
        source,
        definition: d,
        platformApp: await this.platformApp(key),
        ...(newest ? { label: newest.label, publisher: newest.publisher, latest: newest.definition.version } : {}),
      };
    }
    const r = await this.db.tx(tenantId, (q) => q.selectFrom('ew.connectors').selectAll().where('key', '=', key).executeTakeFirst());
    if (!r) throw new DomainError('NOT_FOUND', `This workspace has no connector ${key}`);
    return {
      source,
      definition: r.definition as unknown as ConnectorDefinition,
      version: r.version,
      updatedAt: new Date(r.updated_at).toISOString(),
      platformApp: false,
    };
  }

  /** Create or change a workspace connector (pass the version you read to change one). */
  async save(tenantId: string, input: unknown, actor: Actor, expectedVersion?: number): Promise<AvailableConnector> {
    const r = checkConnectorDefinition(input);
    if (!r.definition)
      throw new DomainError('VALIDATION_FAILED', `The connector has ${String(r.issues.length)} problem(s)`, { issues: r.issues });
    const d = r.definition;
    if ((await this.published.latest()).some((c) => c.definition.key === d.key))
      throw new DomainError('CONFLICT', `${d.key} is a published connector; choose another key`);
    const now = this.clock.now();
    const row = await this.db.tx(tenantId, async (q) => {
      const cur = await q.selectFrom('ew.connectors').select('version').where('key', '=', d.key).forUpdate().executeTakeFirst();
      if (cur && expectedVersion !== cur.version)
        throw new DomainError('CONFLICT', `${d.key} changed since you read it (now version ${String(cur.version)})`);
      if (!cur && expectedVersion !== undefined) throw new DomainError('NOT_FOUND', `This workspace has no connector ${d.key}`);
      return cur
        ? q
            .updateTable('ew.connectors')
            .set((eb) => ({ definition: jsonb(d), updated_at: now, updated_by: jsonb(actor), version: eb('version', '+', 1) }))
            .where('tenant_id', '=', tenantId)
            .where('key', '=', d.key)
            .returningAll()
            .executeTakeFirstOrThrow()
        : q
            .insertInto('ew.connectors')
            .values({ tenant_id: tenantId, key: d.key, definition: jsonb(d), updated_at: now, updated_by: jsonb(actor) })
            .returningAll()
            .executeTakeFirstOrThrow();
    });
    return {
      source: 'workspace',
      definition: d,
      version: row.version,
      updatedAt: new Date(row.updated_at).toISOString(),
      platformApp: false,
    };
  }

  /** Remove a workspace connector no connection uses. */
  async remove(tenantId: string, key: string): Promise<void> {
    await this.db.tx(tenantId, async (q) => {
      const users = await q
        .selectFrom('ew.connections')
        .select('name')
        .where('kind', '=', 'connector')
        .where(sql<string>`config->>'connector'`, '=', key)
        .where(sql<string>`config->>'source'`, '=', 'workspace')
        .execute();
      if (users.length > 0)
        throw new DomainError('CONFLICT', `Connections use ${key}: ${users.map((u) => u.name).join(', ')}. Remove them first.`);
      const r = await q.deleteFrom('ew.connectors').where('key', '=', key).executeTakeFirst();
      if (r.numDeletedRows === 0n) throw new DomainError('NOT_FOUND', `This workspace has no connector ${key}`);
    });
  }
}
