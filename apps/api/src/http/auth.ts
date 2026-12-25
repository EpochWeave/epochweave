import type { CommandContext } from '@ew/platform/commands';
import { AGENT_TOKEN_PREFIX } from '@ew/platform/identity';
import type { Actor } from '@ew/shared/contracts';
import { DomainError, isUuid } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';

export function bearer(header: string | undefined): string {
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header ?? '');
  if (!m?.[1]) throw new DomainError('UNAUTHENTICATED', 'Sign in first (send "Authorization: Bearer <token>")');
  return m[1];
}

/**
 * Who is calling the workspace in the path: a member with a session, or an agent token of that
 * workspace (an agent works only in the workspace it was made in).
 */
export async function workspaceContext(p: Platform, authorization: string | undefined, tenantId: string): Promise<{ ctx: CommandContext }> {
  const token = bearer(authorization);
  if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
  let actor: Actor;
  if (token.startsWith(AGENT_TOKEN_PREFIX)) {
    const agent = await p.identity.authenticateAgent(token);
    if (agent.tenantId !== tenantId) throw new DomainError('FORBIDDEN', 'This agent belongs to another workspace');
    actor = { type: 'agent', id: agent.id, onBehalfOf: agent.userId };
  } else {
    const session = await p.identity.authenticate(token);
    await p.identity.roleIn(tenantId, session.user.id); // members only
    actor = { type: 'user', id: session.user.id };
  }
  // A workspace EpochWeave suspended answers nothing until it is restored (ADR 0031).
  const suspended = await p.workspaceSuspended(tenantId);
  if (suspended)
    throw new DomainError(
      'WORKSPACE_SUSPENDED',
      'EpochWeave suspended this workspace. Its data is safe; contact support@epochweave.com to restore it.',
      {
        suspendedAt: suspended.at,
      },
    );
  return { ctx: { tenantId, actor, access: p.access.for(tenantId, actor) } };
}
