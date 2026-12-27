import type { Query } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, uuidv7 } from '@ew/shared/utils';
import { normalizeEmail, OWNER_ROLE, type Role } from '../../domain/policy';
import { LIMITS, toUser, unknownRole, type IdentityContext, type Membership, type User } from './context';

/** Workspaces a person belongs to, invitations, and roles. A workspace always keeps an owner. */
export class Memberships {
  constructor(private readonly ctx: IdentityContext) {}

  private get db() {
    return this.ctx.db;
  }

  private now(): Date {
    return this.ctx.clock.now();
  }

  async workspaces(userId: string): Promise<Membership[]> {
    const rows = await this.db.appDb
      .selectFrom('ew.memberships as m')
      .innerJoin('ew.tenants as t', 't.id', 'm.tenant_id')
      .select(['m.tenant_id', 't.name', 'm.role'])
      .where('m.user_id', '=', userId)
      .orderBy('t.name')
      .execute();
    return rows.map((r) => ({ tenantId: r.tenant_id, workspaceName: r.name, role: r.role }));
  }

  /** The user's role in a workspace, or FORBIDDEN when they are not a member. */
  async roleIn(tenantId: string, userId: string): Promise<Role> {
    const r = await this.db.appDb
      .selectFrom('ew.memberships')
      .select('role')
      .where('tenant_id', '=', tenantId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!r) throw new DomainError('FORBIDDEN', 'You are not a member of this workspace');
    return r.role;
  }

  /**
   * Invite someone by email with a role of the workspace. The token is returned once, for the
   * invitation link. Callers decide who may invite (see the members commands).
   */
  async invite(
    tenantId: string,
    invitedBy: string,
    emailInput: string,
    role: Role,
  ): Promise<{ invitationId: string; token: string; expiresAt: string }> {
    const email = normalizeEmail(emailInput);
    const token = randomToken(32);
    const id = uuidv7();
    const expires = new Date(this.now().getTime() + LIMITS.inviteDays * 86_400_000);
    await this.db
      .tx(tenantId, (q) =>
        q
          .insertInto('ew.invitations')
          .values({ id, tenant_id: tenantId, email, role, token_hash: sha256(token), invited_by: invitedBy, expires_at: expires })
          .execute(),
      )
      .catch((e: unknown) => {
        throw unknownRole(e, role);
      });
    return { invitationId: id, token, expiresAt: expires.toISOString() };
  }

  /** A valid invitation by its token, or NOT_FOUND when it is unknown, used or expired. */
  async invitation(token: string): Promise<{ id: string; tenantId: string; email: string; role: string }> {
    // A security-definer function: the invitation's workspace is not known until it is found.
    const inv = await this.db.appDb
      .selectFrom((eb) =>
        eb
          .fn<{ id: string; tenant_id: string; email: string; role: string; expires_at: Date; accepted_at: Date | null }>(
            'ew.invitation_by_token',
            [eb.val(sha256(token))],
          )
          .as('i'),
      )
      .selectAll()
      .executeTakeFirst();
    if (!inv || inv.accepted_at !== null || new Date(inv.expires_at) <= this.now())
      throw new DomainError('NOT_FOUND', 'This invitation is not valid any more');
    return { id: inv.id, tenantId: inv.tenant_id, email: inv.email, role: inv.role };
  }

  /**
   * What the invitation page shows before anyone signs in: the workspace and the address it was
   * sent to. Only the holder of the link's token can ask.
   */
  async previewInvitation(token: string): Promise<{ workspaceName: string; email: string }> {
    const inv = await this.invitation(token);
    const t = await this.db.appDb.selectFrom('ew.tenants').select('name').where('id', '=', inv.tenantId).executeTakeFirst();
    return { workspaceName: t?.name ?? '', email: inv.email };
  }

  /** Accept an invitation as the signed-in user, whose email must match it. */
  async accept(token: string, user: User): Promise<Membership> {
    const found = await this.invitation(token);
    const inv = { id: found.id, tenant_id: found.tenantId, email: found.email, role: found.role };
    if (inv.email !== user.email) throw new DomainError('FORBIDDEN', 'This invitation was sent to a different email address');
    await this.db.tx(inv.tenant_id, async (q) => {
      await q.updateTable('ew.invitations').set({ accepted_at: this.now() }).where('id', '=', inv.id).execute();
      const added = await q
        .insertInto('ew.memberships')
        .values({ tenant_id: inv.tenant_id, user_id: user.id, role: inv.role })
        .onConflict((oc) => oc.columns(['tenant_id', 'user_id']).doNothing())
        .executeTakeFirst();
      if (added.numInsertedOrUpdatedRows === 1n)
        await this.ctx.hooks.membershipChanged?.(q, { tenantId: inv.tenant_id, userId: user.id, to: inv.role });
    });
    return (
      (await this.workspaces(user.id)).find((m) => m.tenantId === inv.tenant_id) ?? {
        tenantId: inv.tenant_id,
        workspaceName: '',
        role: inv.role,
      }
    );
  }

  /** Members of a workspace with their roles. */
  async members(tenantId: string): Promise<{ user: User; role: Role }[]> {
    const rows = await this.db.appDb
      .selectFrom('ew.memberships as m')
      .innerJoin('ew.users as u', 'u.id', 'm.user_id')
      .select(['u.id', 'u.email', 'u.display_name', 'm.role'])
      .where('m.tenant_id', '=', tenantId)
      .orderBy('u.display_name')
      .orderBy('u.email')
      .execute();
    return rows.map((r) => ({ user: toUser(r), role: r.role }));
  }

  /**
   * Change a member's role (or remove them with `to` undefined). Callers decide who may do this;
   * identity keeps the one invariant: a workspace always keeps an owner.
   */
  async setRole(tenantId: string, userId: string, to: Role | undefined): Promise<{ from: Role }> {
    return this.db.tx(tenantId, async (q) => {
      const rows = await q.selectFrom('ew.memberships').select(['user_id', 'role']).where('tenant_id', '=', tenantId).forUpdate().execute();
      const from = rows.find((r) => r.user_id === userId)?.role;
      if (from === undefined) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
      if (from === to) return { from };
      if (from === OWNER_ROLE && rows.filter((r) => r.role === OWNER_ROLE).length === 1)
        throw new DomainError('CONFLICT', 'A workspace needs at least one owner; make someone else owner first');
      if (to === undefined) await q.deleteFrom('ew.memberships').where('tenant_id', '=', tenantId).where('user_id', '=', userId).execute();
      else
        await q
          .updateTable('ew.memberships')
          .set({ role: to })
          .where('tenant_id', '=', tenantId)
          .where('user_id', '=', userId)
          .execute()
          .catch((e: unknown) => {
            throw unknownRole(e, to);
          });
      await this.ctx.hooks.membershipChanged?.(q, { tenantId, userId, from, ...(to !== undefined ? { to } : {}) });
      return { from };
    });
  }

  /** The person who made a workspace owns it. */
  async addOwner(q: Query, tenantId: string, userId: string): Promise<void> {
    await this.ctx.hooks.workspaceCreated?.(q, tenantId, userId);
    await q.insertInto('ew.memberships').values({ tenant_id: tenantId, user_id: userId, role: OWNER_ROLE }).execute();
    await this.ctx.hooks.membershipChanged?.(q, { tenantId, userId, to: OWNER_ROLE });
  }
}
