import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { systemClock, type Clock } from '@ew/shared/utils';
import { aiSettingsSchema, type AiSettings } from '../domain/settings';
import type { Usage } from '../domain/request';

export const AI_MIGRATIONS: readonly Migration[] = [
  {
    id: '0009_ai',
    sql: `
CREATE TABLE ew.ai_settings (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  settings jsonb NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by jsonb NOT NULL
);
CREATE TABLE ew.ai_usage (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  purpose text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  input_tokens integer NOT NULL,
  output_tokens integer NOT NULL
);
CREATE INDEX ai_usage_month ON ew.ai_usage (tenant_id, at);
ALTER TABLE ew.ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.ai_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE ew.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.ai_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.ai_settings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON ew.ai_usage
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.ai_settings TO ew_app;
GRANT SELECT, INSERT ON ew.ai_usage TO ew_app;
`,
  },
];

export interface UsageSummary {
  readonly month: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly calls: number;
  readonly byPurpose: readonly { purpose: string; tokens: number; calls: number }[];
}

/** AI settings and the usage log of each workspace. */
export class AiStore {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  async settings(tenantId: string): Promise<AiSettings | undefined> {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query<{ settings: unknown }>('SELECT settings FROM ew.ai_settings');
      const row = r.rows[0];
      return row ? aiSettingsSchema.parse(row.settings) : undefined;
    });
  }

  async configure(tenantId: string, settings: AiSettings, actor: Actor): Promise<void> {
    await this.db.withTenant(tenantId, async (c) => {
      await c.query(
        `INSERT INTO ew.ai_settings (tenant_id, settings, updated_at, updated_by)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
        [JSON.stringify(settings), this.clock.now(), JSON.stringify(actor)],
      );
    });
  }

  async clear(tenantId: string): Promise<void> {
    await this.db.withTenant(tenantId, async (c) => {
      await c.query('DELETE FROM ew.ai_settings');
    });
  }

  async record(tenantId: string, entry: { actor: Actor; purpose: string; provider: string; model: string; usage: Usage }): Promise<void> {
    await this.db.withTenant(tenantId, async (c) => {
      await c.query(
        `INSERT INTO ew.ai_usage (tenant_id, at, actor, purpose, provider, model, input_tokens, output_tokens)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7)`,
        [
          this.clock.now(),
          JSON.stringify(entry.actor),
          entry.purpose,
          entry.provider,
          entry.model,
          entry.usage.inputTokens,
          entry.usage.outputTokens,
        ],
      );
    });
  }

  /** Usage in the current calendar month (UTC). */
  async month(tenantId: string): Promise<UsageSummary> {
    const now = this.clock.now();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query<{ purpose: string; i: string; o: string; n: string }>(
        'SELECT purpose, sum(input_tokens) AS i, sum(output_tokens) AS o, count(*) AS n FROM ew.ai_usage WHERE at >= $1 GROUP BY purpose ORDER BY purpose',
        [start],
      );
      const rows = r.rows.map((x) => ({ purpose: x.purpose, input: Number(x.i), output: Number(x.o), calls: Number(x.n) }));
      return {
        month: start.toISOString().slice(0, 7),
        inputTokens: rows.reduce((a, x) => a + x.input, 0),
        outputTokens: rows.reduce((a, x) => a + x.output, 0),
        calls: rows.reduce((a, x) => a + x.calls, 0),
        byPurpose: rows.map((x) => ({ purpose: x.purpose, tokens: x.input + x.output, calls: x.calls })),
      };
    });
  }
}
