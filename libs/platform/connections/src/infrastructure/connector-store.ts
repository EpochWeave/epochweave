import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import type { Actor, ConnectorDefinition } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';
import { checkConnectorDefinition } from '../domain/connector-check';

export type ConnectorSource = 'platform' | 'workspace';

/** A connector as offered to a workspace. */
export interface AvailableConnector {
  readonly source: ConnectorSource;
  readonly definition: ConnectorDefinition;
  /** Workspace connectors: the stored version, for optimistic saves. */
  readonly version?: number;
  readonly updatedAt?: string;
  /** OAuth connectors: whether the platform has its own app for it (otherwise the workspace brings one). */
  readonly platformApp: boolean;
}

/** Platform connectors from JSON files; a file that does not check stops the process at start. */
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

/**
 * Platform connectors (shipped with the platform) and each workspace's own connectors
 * (`ew.connectors`). Workspace keys may not take a platform key, so a key names one connector.
 */
export class ConnectorStore {
  private readonly platform: ReadonlyMap<string, ConnectorDefinition>;
  private readonly clock: Clock;

  constructor(
    private readonly db: TenantDatabase,
    platform: readonly ConnectorDefinition[],
    private readonly platformApps: (key: string) => boolean = () => false,
    clock?: Clock,
  ) {
    this.platform = new Map(platform.map((d) => [d.key, d]));
    this.clock = clock ?? systemClock;
  }

  async list(tenantId: string): Promise<AvailableConnector[]> {
    const own = await this.db.tx(tenantId, (q) => q.selectFrom('ew.connectors').selectAll().orderBy('key').execute());
    return [
      ...[...this.platform.values()].map((d) => ({ source: 'platform' as const, definition: d, platformApp: this.platformApps(d.key) })),
      ...own.map((r) => ({
        source: 'workspace' as const,
        definition: r.definition as unknown as ConnectorDefinition,
        version: r.version,
        updatedAt: new Date(r.updated_at).toISOString(),
        platformApp: false,
      })),
    ];
  }

  async get(tenantId: string, source: ConnectorSource, key: string): Promise<AvailableConnector> {
    if (source === 'platform') {
      const d = this.platform.get(key);
      if (!d) throw new DomainError('NOT_FOUND', `There is no connector ${key}`);
      return { source, definition: d, platformApp: this.platformApps(key) };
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
    if (this.platform.has(d.key)) throw new DomainError('CONFLICT', `${d.key} is a platform connector; choose another key`);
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
