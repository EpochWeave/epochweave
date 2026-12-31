import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel } from '@ew/platform/data';
import type { IdentityService } from '@ew/platform/identity';
import type { StaffService } from '@ew/platform/staff';
import type { TableRow, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, type Clock, eachApart } from '@ew/shared/utils';
import type { Mailer } from '@ew/platform/identity';

/** How long an owner has to change their mind before a workspace and everything in it is deleted. */
export const DELETION_WAIT_DAYS = 30;

export interface DeletionStatus {
  readonly requestedAt: string;
  readonly dueAt: string;
  readonly requestedBy: string | null;
}

export interface LifecycleDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly mailer: Mailer;
  readonly identity: Pick<IdentityService, 'members'>;
  readonly staff: Pick<StaffService, 'tx' | 'record'>;
  /** Runs a command as the caller, with every permission check (exports read through it). */
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
  readonly models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  readonly metadata: (tenantId: string) => Promise<{ version: number; requested: readonly string[]; tenantEntries: readonly unknown[] }>;
}

type TenantRow = Pick<
  TableRow<'ew.tenants'>,
  'name' | 'settings' | 'time_zone' | 'created_at' | 'deletion_requested_at' | 'deletion_due_at'
> & {
  requested_by: string | null;
};

/**
 * A workspace's end of life (ADR 0034): an owner asks to delete it, every owner is told, and it is
 * deleted after the waiting period unless an owner cancels. Owners can take a full export first.
 */
export class WorkspaceLifecycle {
  constructor(private readonly deps: LifecycleDeps) {}

  private async tenant(tenantId: string): Promise<TenantRow> {
    const r = await this.deps.db.systemDb
      .selectFrom('ew.tenants as t')
      .leftJoin('ew.users as u', 'u.id', 't.deletion_requested_by')
      .select([
        't.name',
        't.settings',
        't.time_zone',
        't.created_at',
        't.deletion_requested_at',
        't.deletion_due_at',
        'u.display_name as requested_by',
      ])
      .where('t.id', '=', tenantId)
      .where('t.purged_at', 'is', null)
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such workspace');
    return r;
  }

  private status(r: TenantRow): DeletionStatus | null {
    if (r.deletion_due_at === null || r.deletion_requested_at === null) return null;
    return {
      requestedAt: new Date(r.deletion_requested_at).toISOString(),
      dueAt: new Date(r.deletion_due_at).toISOString(),
      requestedBy: r.requested_by,
    };
  }

  async deletion(tenantId: string): Promise<DeletionStatus | null> {
    return this.status(await this.tenant(tenantId));
  }

  private async tellOwners(tenantId: string, subject: string, text: (name: string) => string): Promise<void> {
    const owners = (await this.deps.identity.members(tenantId)).filter((m) => m.role === 'owner');
    for (const o of owners) await this.deps.mailer.send({ to: o.user.email, subject, text: text(o.user.displayName) });
  }

  async requestDeletion(tenantId: string, userId: string, confirmName: string): Promise<DeletionStatus> {
    const t = await this.tenant(tenantId);
    if (confirmName.trim() !== t.name)
      throw new DomainError('VALIDATION_FAILED', 'Type the workspace’s name exactly to confirm', { field: 'confirmName' });
    const sandbox = await this.deps.db.systemDb
      .selectFrom('ew.sandboxes')
      .select('tenant_id')
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (sandbox) throw new DomainError('CONFLICT', 'This is a sandbox; delete it from its workspace’s Sandboxes page');
    const now = this.deps.clock.now();
    const due = new Date(now.getTime() + DELETION_WAIT_DAYS * 86_400_000);
    const r = await this.deps.db.systemDb
      .updateTable('ew.tenants')
      .set({ deletion_requested_at: now, deletion_due_at: due, deletion_requested_by: userId })
      .where('id', '=', tenantId)
      .where('deletion_due_at', 'is', null)
      .where('purged_at', 'is', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'This workspace is already set to be deleted');
    const day = due.toISOString().slice(0, 10);
    await this.tellOwners(
      tenantId,
      `${t.name} will be deleted on ${day}`,
      (name) =>
        `Hello ${name},\n\nAn owner of ${t.name} asked to delete the workspace. On ${day} it is deleted with every record, file and setting in it, and this cannot be undone.\n\nTo keep it, an owner can cancel in Settings > General before then. To keep a copy, export the workspace's data from the same page.\n`,
    );
    return (await this.deletion(tenantId)) as DeletionStatus;
  }

  async cancelDeletion(tenantId: string): Promise<void> {
    const t = await this.tenant(tenantId);
    const r = await this.deps.db.systemDb
      .updateTable('ew.tenants')
      .set({ deletion_requested_at: null, deletion_due_at: null, deletion_requested_by: null })
      .where('id', '=', tenantId)
      .where('deletion_due_at', 'is not', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'This workspace is not set to be deleted');
    await this.tellOwners(
      tenantId,
      `${t.name} will not be deleted`,
      (name) => `Hello ${name},\n\nAn owner cancelled the deletion of ${t.name}. Nothing changes.\n`,
    );
  }

  /**
   * Delete every workspace whose waiting period is over, with its sandboxes. The staff log records
   * each deletion first, so the workspace keeps a tombstone row (its name) that the entry points at.
   */
  async purgeDue(): Promise<string[]> {
    const now = this.deps.clock.now();
    const due = await this.deps.db.systemDb
      .selectFrom('ew.tenants')
      .select(['id', 'name'])
      .where('deletion_due_at', '<=', now)
      .where('purged_at', 'is', null)
      .orderBy('deletion_due_at')
      .limit(20)
      .execute();
    const done: string[] = [];
    await eachApart(due, async (t) => {
      const owners = (await this.deps.identity.members(t.id)).filter((m) => m.role === 'owner').map((m) => m.user);
      const sandboxes = await this.deps.db.systemDb.selectFrom('ew.sandboxes').select('tenant_id').where('source_id', '=', t.id).execute();
      await this.deps.staff.tx((q) =>
        this.deps.staff.record(q, {
          staffId: null,
          action: 'workspace.delete',
          targetType: 'workspace',
          targetId: t.id,
          tenantId: t.id,
          reason: `The owners asked for deletion; the ${String(DELETION_WAIT_DAYS)}-day wait ended`,
          detail: { sandboxes: sandboxes.length },
        }),
      );
      for (const s of sandboxes) await this.deps.db.dropTenant(s.tenant_id);
      await this.deps.db.dropTenant(t.id);
      for (const o of owners)
        await this.deps.mailer.send({
          to: o.email,
          subject: `${t.name} has been deleted`,
          text: `Hello ${o.displayName},\n\n${t.name} and everything in it has been deleted, as an owner asked ${String(DELETION_WAIT_DAYS)} days ago. Your EpochWeave account and your other workspaces are unchanged.\n`,
        });
      done.push(t.id);
    });
    return done;
  }

  /**
   * Everything in the workspace as one JSON document, written piece by piece: settings, members,
   * its own metadata and installed modules, and every record of every object the caller can read.
   */
  async *export(ctx: CommandContext): AsyncGenerator<string> {
    const t = await this.tenant(ctx.tenantId);
    const meta = await this.deps.metadata(ctx.tenantId);
    const members = (await this.deps.identity.members(ctx.tenantId)).map((m) => ({
      email: m.user.email,
      name: m.user.displayName,
      role: m.role,
    }));
    const head = {
      format: 'epochweave.export/1',
      exportedAt: this.deps.clock.now().toISOString(),
      workspace: {
        id: ctx.tenantId,
        name: t.name,
        createdAt: new Date(t.created_at).toISOString(),
        timeZone: t.time_zone,
        settings: t.settings,
      },
      members,
      metadata: { version: meta.version, modules: meta.requested, entries: meta.tenantEntries },
    };
    const text = JSON.stringify(head);
    yield `${text.slice(0, -1)},"records":{`;
    let firstObject = true;
    for (const key of [...(await this.deps.models(ctx.tenantId)).keys()].sort()) {
      yield `${firstObject ? '' : ','}${JSON.stringify(key)}:[`;
      firstObject = false;
      let after: string | undefined;
      let firstRecord = true;
      do {
        const page = (await this.deps.execute(ctx, 'records.list', { object: key, limit: 500, ...(after ? { after } : {}) })) as {
          records: unknown[];
          next?: string;
        };
        for (const r of page.records) {
          yield `${firstRecord ? '' : ','}${JSON.stringify(r)}`;
          firstRecord = false;
        }
        after = page.next;
      } while (after !== undefined);
      yield ']';
    }
    yield '}}';
  }
}
