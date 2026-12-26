import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';

/** A workflow id: "workflow:<layer>.<key>". */
const WORKFLOW_ID = /^workflow:[a-z][a-zA-Z0-9]*\.[a-zA-Z][a-zA-Z0-9]{0,79}$/;
/** Drafts are JSON people are still editing; this keeps one from growing without bound. */
const MAX_DRAFT_BYTES = 256 * 1024;

export interface WorkflowDraft {
  readonly workflow: string;
  readonly props: Record<string, unknown>;
  readonly savedAt: string;
  readonly savedBy: Actor;
}

/**
 * Drafts of workflows, saved on the server as people edit (the editor saves on its own a moment
 * after each change). A draft may be incomplete; publishing checks it as a metadata change.
 */
export class WorkflowDrafts {
  constructor(private readonly deps: { db: TenantDatabase; clock?: Clock }) {}

  private id(workflow: string): string {
    if (!WORKFLOW_ID.test(workflow)) throw new DomainError('VALIDATION_FAILED', `${workflow} is not a workflow id`);
    return workflow;
  }

  async list(tenantId: string): Promise<WorkflowDraft[]> {
    const rows = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_drafts').selectAll().orderBy('saved_at', 'desc').execute(),
    );
    return rows.map((r) => ({
      workflow: r.workflow,
      props: r.props as Record<string, unknown>,
      savedAt: new Date(r.saved_at).toISOString(),
      savedBy: r.saved_by as unknown as Actor,
    }));
  }

  async get(tenantId: string, workflow: string): Promise<WorkflowDraft | null> {
    const id = this.id(workflow);
    const r = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_drafts').selectAll().where('workflow', '=', id).executeTakeFirst(),
    );
    return r
      ? {
          workflow: r.workflow,
          props: r.props as Record<string, unknown>,
          savedAt: new Date(r.saved_at).toISOString(),
          savedBy: r.saved_by as unknown as Actor,
        }
      : null;
  }

  async save(tenantId: string, workflow: string, props: Record<string, unknown>, actor: Actor): Promise<{ savedAt: string }> {
    const id = this.id(workflow);
    if (Buffer.byteLength(JSON.stringify(props)) > MAX_DRAFT_BYTES)
      throw new DomainError('VALIDATION_FAILED', 'A workflow draft is at most 256 KB');
    if (typeof props['name'] !== 'string' || !Array.isArray(props['steps']) || typeof props['trigger'] !== 'object')
      throw new DomainError('VALIDATION_FAILED', 'A draft needs a name, a trigger and steps');
    const at = (this.deps.clock ?? systemClock).now();
    const values = { props: jsonb(props), saved_by: jsonb(actor), saved_at: at };
    await this.deps.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.workflow_drafts')
        .values({ tenant_id: tenantId, workflow: id, ...values })
        .onConflict((oc) => oc.columns(['tenant_id', 'workflow']).doUpdateSet(values))
        .execute(),
    );
    return { savedAt: at.toISOString() };
  }

  async discard(tenantId: string, workflow: string): Promise<void> {
    const id = this.id(workflow);
    await this.deps.db.tx(tenantId, (q) => q.deleteFrom('ew.workflow_drafts').where('workflow', '=', id).execute());
  }
}
