import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import { jsonb } from '@ew/platform/tenancy';
import { uuidv7 } from '@ew/shared/utils';

/** Each person's conversations with the assistant (ADR 0037), private under row-level security. */
export const ASSISTANT_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_assistant_threads',
    sql: `
CREATE TABLE ew.assistant_threads (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  title text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX assistant_threads_person ON ew.assistant_threads (tenant_id, user_id, updated_at DESC);
ALTER TABLE ew.assistant_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.assistant_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.assistant_threads
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.assistant_threads TO ew_app;
`,
  },
];

/** A conversation keeps its newest messages only. */
const KEEP = 100;
/** The panel lists this many conversations. */
const LIST = 50;

/**
 * Conversations belong to one person: every query is scoped to their id as well as the workspace.
 * Messages are JSON the assistant writes and checks; the store does not read them.
 */
export class AssistantThreads {
  constructor(private readonly db: TenantDatabase) {}

  list(tenantId: string, userId: string): Promise<{ id: string; title: string; updatedAt: string; messages: number }[]> {
    return this.db.tx(tenantId, async (q) => {
      const rows = await q
        .selectFrom('ew.assistant_threads')
        .select((eb) => ['id', 'title', 'updated_at', eb.fn<number>('jsonb_array_length', ['messages']).as('count')])
        .where('user_id', '=', userId)
        .orderBy('updated_at', 'desc')
        .limit(LIST)
        .execute();
      return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: new Date(r.updated_at).toISOString(), messages: r.count }));
    });
  }

  get(
    tenantId: string,
    userId: string,
    id: string,
  ): Promise<{ id: string; title: string; messages: readonly unknown[]; updatedAt: string } | undefined> {
    return this.db.tx(tenantId, async (q) => {
      const r = await q
        .selectFrom('ew.assistant_threads')
        .select(['id', 'title', 'messages', 'updated_at'])
        .where('user_id', '=', userId)
        .where('id', '=', id)
        .executeTakeFirst();
      return r
        ? {
            id: r.id,
            title: r.title,
            messages: Array.isArray(r.messages) ? (r.messages as unknown[]) : [],
            updatedAt: new Date(r.updated_at).toISOString(),
          }
        : undefined;
    });
  }

  save(tenantId: string, userId: string, t: { id?: string; title: string; messages: readonly unknown[] }): Promise<{ id: string }> {
    const messages = jsonb(t.messages.slice(-KEEP));
    const title = t.title.slice(0, 200);
    return this.db.tx(tenantId, async (q) => {
      if (t.id !== undefined) {
        const r = await q
          .updateTable('ew.assistant_threads')
          .set({ title, messages, updated_at: new Date() })
          .where('user_id', '=', userId)
          .where('id', '=', t.id)
          .executeTakeFirst();
        if (Number(r.numUpdatedRows) > 0) return { id: t.id };
      }
      const id = uuidv7();
      await q.insertInto('ew.assistant_threads').values({ tenant_id: tenantId, id, user_id: userId, title, messages }).execute();
      return { id };
    });
  }

  async remove(tenantId: string, userId: string, id: string): Promise<void> {
    await this.db.tx(tenantId, (q) => q.deleteFrom('ew.assistant_threads').where('user_id', '=', userId).where('id', '=', id).execute());
  }
}
