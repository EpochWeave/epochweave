import { jsonb, type Migration, type TenantDatabase } from '@ew/platform/tenancy';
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
    const row = await this.db.tx(tenantId, (q) => q.selectFrom('ew.ai_settings').select('settings').executeTakeFirst());
    return row ? aiSettingsSchema.parse(row.settings) : undefined;
  }

  async configure(tenantId: string, settings: AiSettings, actor: Actor): Promise<void> {
    const change = { settings: jsonb(settings), updated_at: this.clock.now(), updated_by: jsonb(actor) };
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.ai_settings')
        .values({ tenant_id: tenantId, ...change })
        .onConflict((oc) => oc.column('tenant_id').doUpdateSet(change))
        .execute(),
    );
  }

  async clear(tenantId: string): Promise<void> {
    await this.db.tx(tenantId, (q) => q.deleteFrom('ew.ai_settings').execute());
  }

  async record(tenantId: string, entry: { actor: Actor; purpose: string; provider: string; model: string; usage: Usage }): Promise<void> {
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.ai_usage')
        .values({
          tenant_id: tenantId,
          at: this.clock.now(),
          actor: jsonb(entry.actor),
          purpose: entry.purpose,
          provider: entry.provider,
          model: entry.model,
          input_tokens: entry.usage.inputTokens,
          output_tokens: entry.usage.outputTokens,
        })
        .execute(),
    );
  }

  /** Usage in the current calendar month (UTC). */
  async month(tenantId: string): Promise<UsageSummary> {
    const now = this.clock.now();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const sums = await this.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.ai_usage')
        .select((eb) => [
          'purpose',
          eb.fn.sum<string>('input_tokens').as('i'),
          eb.fn.sum<string>('output_tokens').as('o'),
          eb.fn.countAll<string>().as('n'),
        ])
        .where('at', '>=', start)
        .groupBy('purpose')
        .orderBy('purpose')
        .execute(),
    );
    const rows = sums.map((x) => ({ purpose: x.purpose, input: Number(x.i), output: Number(x.o), calls: Number(x.n) }));
    return {
      month: start.toISOString().slice(0, 7),
      inputTokens: rows.reduce((a, x) => a + x.input, 0),
      outputTokens: rows.reduce((a, x) => a + x.output, 0),
      calls: rows.reduce((a, x) => a + x.calls, 0),
      byPurpose: rows.map((x) => ({ purpose: x.purpose, tokens: x.input + x.output, calls: x.calls })),
    };
  }
}
