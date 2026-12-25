import type { TableRow } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, uuidv7 } from '@ew/shared/utils';
import type { Role } from '../../domain/policy';
import { AGENT_TOKEN_PREFIX, unknownRole, type Agent, type IdentityContext } from './context';
import type { Memberships } from './memberships';

const toAgent = (r: TableRow<'ew.agents'>): Agent => ({
  id: r.id,
  tenantId: r.tenant_id,
  userId: r.user_id,
  name: r.name,
  role: r.role,
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.expires_at ? { expiresAt: new Date(r.expires_at).toISOString() } : {}),
  ...(r.last_used_at ? { lastUsedAt: new Date(r.last_used_at).toISOString() } : {}),
});

/** Agents: tokens that act for one person in one workspace, with a role of that workspace. */
export class Agents {
  constructor(
    private readonly ctx: IdentityContext,
    private readonly memberships: Memberships,
  ) {}

  private get db() {
    return this.ctx.db;
  }

  private now(): Date {
    return this.ctx.clock.now();
  }

  /** Create an agent acting for `userId`. The token is returned once. */
  async create(input: {
    tenantId: string;
    userId: string;
    name: string;
    role: Role;
    expiresAt?: string;
  }): Promise<{ agent: Agent; token: string }> {
    const name = input.name.trim();
    if (name.length < 1 || name.length > 80)
      throw new DomainError('VALIDATION_FAILED', 'Name the agent (up to 80 characters)', { field: 'name' });
    if (input.expiresAt !== undefined && new Date(input.expiresAt) <= this.now())
      throw new DomainError('VALIDATION_FAILED', 'The expiry must be in the future', { field: 'expiresAt' });
    await this.memberships.roleIn(input.tenantId, input.userId);
    const token = `${AGENT_TOKEN_PREFIX}${randomToken(32)}`;
    const id = uuidv7();
    const row = await this.db.appTx(async (q) => {
      const r = await q
        .insertInto('ew.agents')
        .values({
          id,
          tenant_id: input.tenantId,
          user_id: input.userId,
          name,
          role: input.role,
          token_hash: sha256(token),
          created_at: this.now(),
          expires_at: input.expiresAt ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow()
        .catch((e: unknown) => {
          throw unknownRole(e, input.role);
        });
      await this.ctx.hooks.agentChanged?.(q, { tenantId: input.tenantId, agentId: id, to: input.role });
      return r;
    });
    return { agent: toAgent(row), token };
  }

  /**
   * The agent for a token, or UNAUTHENTICATED. An agent stops working when it is revoked or
   * expires, and when its person leaves the workspace or is disabled.
   */
  async authenticate(token: string): Promise<Agent> {
    const fail = new DomainError('UNAUTHENTICATED', 'This agent token is not valid');
    if (!token.startsWith(AGENT_TOKEN_PREFIX)) throw fail;
    const row = await this.db.appTx(async (q) => {
      const r = await q
        .selectFrom('ew.agents as a')
        .innerJoin('ew.users as u', 'u.id', 'a.user_id')
        .selectAll('a')
        .select((eb) => [
          'u.disabled_at',
          eb
            .exists(
              eb
                .selectFrom('ew.memberships as m')
                .select('m.user_id')
                .whereRef('m.tenant_id', '=', 'a.tenant_id')
                .whereRef('m.user_id', '=', 'a.user_id'),
            )
            .as('member'),
        ])
        .where('a.token_hash', '=', sha256(token))
        .executeTakeFirst();
      if (r && r.revoked_at === null && (!r.last_used_at || this.now().getTime() - new Date(r.last_used_at).getTime() > 60_000))
        await q.updateTable('ew.agents').set({ last_used_at: this.now() }).where('id', '=', r.id).execute();
      return r;
    });
    if (!row || row.revoked_at !== null || row.disabled_at !== null || !row.member) throw fail;
    if (row.expires_at !== null && new Date(row.expires_at) <= this.now()) throw fail;
    return toAgent(row);
  }

  /** Agents of a workspace that are not revoked; only one person's when `userId` is given. */
  async list(tenantId: string, userId?: string): Promise<Agent[]> {
    let query = this.db.appDb.selectFrom('ew.agents').selectAll().where('tenant_id', '=', tenantId).where('revoked_at', 'is', null);
    if (userId !== undefined) query = query.where('user_id', '=', userId);
    return (await query.orderBy('created_at').execute()).map(toAgent);
  }

  /** Revoke an agent; its token stops working at once. */
  async revoke(tenantId: string, agentId: string): Promise<void> {
    await this.db.appTx(async (q) => {
      const r = await q
        .updateTable('ew.agents')
        .set({ revoked_at: this.now() })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', agentId)
        .where('revoked_at', 'is', null)
        .returning('role')
        .executeTakeFirst();
      if (!r) throw new DomainError('NOT_FOUND', 'No such agent');
      await this.ctx.hooks.agentChanged?.(q, { tenantId, agentId, from: r.role });
    });
  }
}
