import type { Migration, Query, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';

/**
 * Platform-wide switches staff turn on and off from the console (ADR 0034). Most start on, and a
 * switch marked `perWorkspace` can also be turned off for one workspace; off for the platform
 * stops it everywhere. An opt-in switch (`defaultEnabled: false`) starts off, can be turned on for
 * the platform or for chosen workspaces, and a workspace's own setting wins over the platform's.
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
  workspaceConnectors: {
    label: 'Workspace connectors',
    description: 'Workspaces can write and import their own connectors (ADR 0039). Off unless turned on.',
    perWorkspace: true,
    commands: ['connectors.save', 'connectors.remove', 'connectors.import', 'connectors.check'],
    defaultEnabled: false,
  },
} as const satisfies Record<
  string,
  { label: string; description: string; perWorkspace: boolean; commands: readonly string[]; defaultEnabled?: boolean }
>;

/** Whether a switch is on when staff never set it (most are on; some are opt-in). */
export function switchDefault(key: SwitchKey): boolean {
  const def = PLATFORM_SWITCHES[key];
  return 'defaultEnabled' in def ? def.defaultEnabled : true;
}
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
  /** Starts off; a workspace turned on by itself keeps it while the platform has it off. */
  readonly optIn: boolean;
  readonly enabled: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  /** Workspaces where this switch is off although the platform has it on. */
  readonly offIn: readonly { readonly tenantId: string; readonly name: string }[];
  /** Workspaces where this switch is on although the platform has it off by default. */
  readonly onIn: readonly { readonly tenantId: string; readonly name: string }[];
}

/** How long a process trusts what it read; a change reaches every instance within this time. */
const CACHE_MS = 10_000;

export class PlatformSwitches {
  private cache: { at: number; platform: Map<string, boolean>; workspaces: Map<string, boolean> } | undefined;

  constructor(private readonly db: TenantDatabase) {}

  private async load(): Promise<NonNullable<typeof this.cache>> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache;
    const [p, w] = await Promise.all([
      this.db.systemDb.selectFrom('ew.platform_switches').select(['key', 'enabled']).execute(),
      this.db.systemDb.selectFrom('ew.workspace_switches').select(['tenant_id', 'key', 'enabled']).execute(),
    ]);
    this.cache = {
      at: Date.now(),
      platform: new Map(p.map((r) => [r.key, r.enabled])),
      workspaces: new Map(w.map((r) => [`${r.tenant_id}:${r.key}`, r.enabled])),
    };
    return this.cache;
  }

  /**
   * Off when staff turned it off for the platform. Otherwise a workspace's own setting wins, then
   * the platform's, then the switch's default (most are on; opt-in ones are off).
   */
  async enabled(key: SwitchKey, tenantId?: string): Promise<boolean> {
    const c = await this.load();
    const platform = c.platform.get(key);
    const own = tenantId === undefined ? undefined : c.workspaces.get(`${tenantId}:${key}`);
    // A switch that starts on is a kill switch: off for the platform is off everywhere. One that
    // starts off is opt-in: off for the platform means off unless turned on for a workspace.
    if (switchDefault(key)) return platform === false ? false : (own ?? platform ?? true);
    return own ?? platform ?? false;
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
    const rows = await this.db.systemDb
      .selectFrom('ew.platform_switches as p')
      .leftJoin('ew.staff as s', 's.id', 'p.updated_by')
      .select(['p.key', 'p.enabled', 'p.updated_at', 's.name'])
      .execute();
    const own = await this.db.systemDb
      .selectFrom('ew.workspace_switches as w')
      .innerJoin('ew.tenants as t', 't.id', 'w.tenant_id')
      .select(['w.key', 'w.tenant_id', 't.name', 'w.enabled'])
      .orderBy('t.name')
      .execute();
    return (Object.keys(PLATFORM_SWITCHES) as SwitchKey[]).map((key) => {
      const r = rows.find((x) => x.key === key);
      const { label, description, perWorkspace } = PLATFORM_SWITCHES[key];
      return {
        key,
        label,
        description,
        perWorkspace,
        optIn: !switchDefault(key),
        enabled: r?.enabled ?? switchDefault(key),
        updatedAt: r ? new Date(r.updated_at).toISOString() : null,
        updatedBy: r?.name ?? null,
        offIn: own.filter((o) => o.key === key && !o.enabled).map((o) => ({ tenantId: o.tenant_id, name: o.name })),
        onIn: own.filter((o) => o.key === key && o.enabled).map((o) => ({ tenantId: o.tenant_id, name: o.name })),
      };
    });
  }

  async set(q: Query, key: SwitchKey, enabled: boolean, staffId: string | null, at: Date): Promise<void> {
    const change = { enabled, updated_at: at, updated_by: staffId };
    await q
      .insertInto('ew.platform_switches')
      .values({ key, ...change })
      .onConflict((oc) => oc.column('key').doUpdateSet(change))
      .execute();
    this.cache = undefined;
  }

  /** `enabled: null` removes the workspace's own setting, so it follows the platform again. */
  async setForWorkspace(q: Query, tenantId: string, key: SwitchKey, enabled: boolean | null, staffId: string, at: Date): Promise<void> {
    if (!PLATFORM_SWITCHES[key].perWorkspace)
      throw new DomainError('VALIDATION_FAILED', `${PLATFORM_SWITCHES[key].label} applies to the whole platform only`);
    if (enabled === null) await q.deleteFrom('ew.workspace_switches').where('tenant_id', '=', tenantId).where('key', '=', key).execute();
    else {
      const change = { enabled, updated_at: at, updated_by: staffId };
      await q
        .insertInto('ew.workspace_switches')
        .values({ tenant_id: tenantId, key, ...change })
        .onConflict((oc) => oc.columns(['tenant_id', 'key']).doUpdateSet(change))
        .execute();
    }
    this.cache = undefined;
  }
}
