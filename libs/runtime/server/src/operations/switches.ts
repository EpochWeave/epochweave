import type { PoolClient } from 'pg';
import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';

/**
 * Platform-wide switches staff turn on and off from the console (ADR 0034). Every switch starts on.
 * A switch marked `perWorkspace` can also be turned off for one workspace.
 */
export const PLATFORM_SWITCHES = {
  signups: { label: 'Sign-up', description: 'New people can create an account and a workspace.', perWorkspace: false, commands: [] },
  ai: {
    label: 'AI composer',
    description: 'Workspaces can design with the AI composer.',
    perWorkspace: true,
    commands: ['composer.'],
  },
  publishing: {
    label: 'Module publishing',
    description: 'Publishers can upload new module versions for review.',
    perWorkspace: false,
    commands: [],
  },
} as const satisfies Record<string, { label: string; description: string; perWorkspace: boolean; commands: readonly string[] }>;
export type SwitchKey = keyof typeof PLATFORM_SWITCHES;

export function isSwitchKey(key: string): key is SwitchKey {
  return Object.hasOwn(PLATFORM_SWITCHES, key);
}

export const SWITCH_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_platform_switches',
    sql: `
CREATE TABLE ew.platform_switches (
  key text PRIMARY KEY,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid REFERENCES ew.staff(id)
);
CREATE TABLE ew.workspace_switches (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  key text NOT NULL,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid REFERENCES ew.staff(id),
  PRIMARY KEY (tenant_id, key)
);
`,
  },
];

export interface SwitchState {
  readonly key: SwitchKey;
  readonly label: string;
  readonly description: string;
  readonly perWorkspace: boolean;
  readonly enabled: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  /** Workspaces where this switch is off although the platform has it on. */
  readonly offIn: readonly { readonly tenantId: string; readonly name: string }[];
}

/** How long a process trusts what it read; a change reaches every instance within this time. */
const CACHE_MS = 10_000;

export class PlatformSwitches {
  private cache: { at: number; platform: Map<string, boolean>; workspaces: Map<string, boolean> } | undefined;

  constructor(private readonly db: TenantDatabase) {}

  private async load(): Promise<NonNullable<typeof this.cache>> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache;
    const [p, w] = await Promise.all([
      this.db.owner.query<{ key: string; enabled: boolean }>('SELECT key, enabled FROM ew.platform_switches'),
      this.db.owner.query<{ tenant_id: string; key: string; enabled: boolean }>(
        'SELECT tenant_id, key, enabled FROM ew.workspace_switches',
      ),
    ]);
    this.cache = {
      at: Date.now(),
      platform: new Map(p.rows.map((r) => [r.key, r.enabled])),
      workspaces: new Map(w.rows.map((r) => [`${r.tenant_id}:${r.key}`, r.enabled])),
    };
    return this.cache;
  }

  /** On unless staff turned it off for the platform, or for this workspace. */
  async enabled(key: SwitchKey, tenantId?: string): Promise<boolean> {
    const c = await this.load();
    if (c.platform.get(key) === false) return false;
    return tenantId === undefined || c.workspaces.get(`${tenantId}:${key}`) !== false;
  }

  async require(key: SwitchKey, tenantId?: string): Promise<void> {
    if (!(await this.enabled(key, tenantId)))
      throw new DomainError(
        'FEATURE_OFF',
        `${PLATFORM_SWITCHES[key].label} is turned off for now. Contact EpochWeave support for details.`,
      );
  }

  /** Refuses a workspace command whose switch is off (commands are matched by name prefix). */
  async gateCommand(tenantId: string, name: string): Promise<void> {
    for (const key of Object.keys(PLATFORM_SWITCHES) as SwitchKey[]) {
      const prefixes: readonly string[] = PLATFORM_SWITCHES[key].commands;
      if (prefixes.some((p) => name.startsWith(p))) await this.require(key, tenantId);
    }
  }

  async list(): Promise<SwitchState[]> {
    const rows = (
      await this.db.owner.query<{ key: string; enabled: boolean; updated_at: Date; name: string | null }>(
        'SELECT p.key, p.enabled, p.updated_at, s.name FROM ew.platform_switches p LEFT JOIN ew.staff s ON s.id = p.updated_by',
      )
    ).rows;
    const off = (
      await this.db.owner.query<{ key: string; tenant_id: string; name: string }>(
        'SELECT w.key, w.tenant_id, t.name FROM ew.workspace_switches w JOIN ew.tenants t ON t.id = w.tenant_id WHERE NOT w.enabled ORDER BY t.name',
      )
    ).rows;
    return (Object.keys(PLATFORM_SWITCHES) as SwitchKey[]).map((key) => {
      const r = rows.find((x) => x.key === key);
      const { label, description, perWorkspace } = PLATFORM_SWITCHES[key];
      return {
        key,
        label,
        description,
        perWorkspace,
        enabled: r?.enabled ?? true,
        updatedAt: r ? new Date(r.updated_at).toISOString() : null,
        updatedBy: r?.name ?? null,
        offIn: off.filter((o) => o.key === key).map((o) => ({ tenantId: o.tenant_id, name: o.name })),
      };
    });
  }

  async set(c: PoolClient, key: SwitchKey, enabled: boolean, staffId: string | null, at: Date): Promise<void> {
    await c.query(
      `INSERT INTO ew.platform_switches (key, enabled, updated_at, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [key, enabled, at.toISOString(), staffId],
    );
    this.cache = undefined;
  }

  /** `enabled: null` removes the workspace's own setting, so it follows the platform again. */
  async setForWorkspace(
    c: PoolClient,
    tenantId: string,
    key: SwitchKey,
    enabled: boolean | null,
    staffId: string,
    at: Date,
  ): Promise<void> {
    if (!PLATFORM_SWITCHES[key].perWorkspace)
      throw new DomainError('VALIDATION_FAILED', `${PLATFORM_SWITCHES[key].label} applies to the whole platform only`);
    if (enabled === null) await c.query('DELETE FROM ew.workspace_switches WHERE tenant_id = $1 AND key = $2', [tenantId, key]);
    else
      await c.query(
        `INSERT INTO ew.workspace_switches (tenant_id, key, enabled, updated_at, updated_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
        [tenantId, key, enabled, at.toISOString(), staffId],
      );
    this.cache = undefined;
  }
}
