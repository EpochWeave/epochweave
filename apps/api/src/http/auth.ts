import type { CommandContext } from '@ew/platform/commands';
import type { Session } from '@ew/platform/identity';
import { DomainError, isUuid } from '@ew/shared/utils';
import type { Platform } from '../platform';

export function bearer(header: string | undefined): string {
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header ?? '');
  if (!m?.[1]) throw new DomainError('UNAUTHENTICATED', 'Sign in first (send "Authorization: Bearer <token>")');
  return m[1];
}

/** Who is calling, and their role in the workspace in the path. */
export async function workspaceContext(
  p: Platform,
  authorization: string | undefined,
  tenantId: string,
): Promise<{ ctx: CommandContext; session: Session }> {
  const session = await p.identity.authenticate(bearer(authorization));
  if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
  const role = await p.identity.roleIn(tenantId, session.user.id);
  return { session, ctx: { tenantId, actor: { type: 'user', id: session.user.id }, role } };
}
