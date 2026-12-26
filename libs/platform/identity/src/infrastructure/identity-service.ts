import type { TenantDatabase } from '@ew/platform/tenancy';
import { systemClock, type Clock } from '@ew/shared/utils';
import type { Role } from '../domain/policy';
import { Accounts, type AccountInfo } from './identity/accounts';
import { Agents } from './identity/agents';
import type { Agent, IdentityHooks, Membership, Sealer, Session, User } from './identity/context';
import { Memberships } from './identity/memberships';
import { PasswordReset } from './identity/password-reset';
import { Sessions, type SessionInfo } from './identity/sessions';
import { SingleSignOn, type ExternalIdentity } from './identity/single-sign-on';
import { TwoFactor } from './identity/two-factor';

export { AGENT_TOKEN_PREFIX } from './identity/context';
export type { Agent, IdentityHooks, Membership, Session, User } from './identity/context';

/**
 * Users, workspaces, memberships, invitations, agents and sessions: one entry point over the
 * focused parts in `./identity`. Tokens are random, returned once and stored only as SHA-256
 * hashes; passwords are stored as Argon2id hashes.
 */
export class IdentityService {
  private readonly sessionStore: Sessions;
  private readonly memberships: Memberships;
  private readonly agentStore: Agents;
  private readonly twoFactor: TwoFactor;
  private readonly accounts: Accounts;
  private readonly resets: PasswordReset;
  private readonly signOn: SingleSignOn;

  constructor(db: TenantDatabase, clock: Clock = systemClock, hooks: IdentityHooks = {}, secrets?: Sealer) {
    const ctx = { db, clock, hooks, secrets };
    this.sessionStore = new Sessions(ctx);
    this.memberships = new Memberships(ctx);
    this.agentStore = new Agents(ctx, this.memberships);
    this.twoFactor = new TwoFactor(ctx, this.sessionStore);
    this.accounts = new Accounts(ctx, this.sessionStore, this.memberships, this.twoFactor);
    this.resets = new PasswordReset(ctx, this.sessionStore);
    this.signOn = new SingleSignOn(ctx, this.sessionStore);
  }

  // Accounts
  signUp(input: {
    email: string;
    password: string;
    displayName: string;
    workspaceName: string;
  }): Promise<{ session: Session; token: string; tenantId: string }> {
    return this.accounts.signUp(input);
  }
  signIn(email: string, password: string): Promise<{ session: Session; token: string } | { mfaRequired: true; challenge: string }> {
    return this.accounts.signIn(email, password);
  }
  account(userId: string): Promise<AccountInfo> {
    return this.accounts.account(userId);
  }
  setDisplayName(userId: string, name: string): Promise<User> {
    return this.accounts.setDisplayName(userId, name);
  }
  changePassword(userId: string, current: string, next: string, keepSession?: string): Promise<void> {
    return this.accounts.changePassword(userId, current, next, keepSession);
  }
  createWorkspace(user: User | { readonly id: string }, name: string, tenantId?: string): Promise<Membership> {
    return this.accounts.createWorkspace(user, name, tenantId);
  }

  // Sessions
  authenticate(token: string): Promise<Session> {
    return this.sessionStore.authenticate(token);
  }
  signOut(token: string): Promise<void> {
    return this.sessionStore.signOut(token);
  }
  sessions(userId: string): Promise<SessionInfo[]> {
    return this.sessionStore.list(userId);
  }
  endSession(userId: string, sessionId: string): Promise<void> {
    return this.sessionStore.end(userId, sessionId);
  }
  endOtherSessions(userId: string, keep: string): Promise<void> {
    return this.sessionStore.endOthers(userId, keep);
  }
  noteSession(sessionId: string, userAgent: string | undefined): Promise<void> {
    return this.sessionStore.note(sessionId, userAgent);
  }

  // Workspaces and members
  workspaces(userId: string): Promise<Membership[]> {
    return this.memberships.workspaces(userId);
  }
  roleIn(tenantId: string, userId: string): Promise<Role> {
    return this.memberships.roleIn(tenantId, userId);
  }
  invite(
    tenantId: string,
    invitedBy: string,
    email: string,
    role: Role,
  ): Promise<{ invitationId: string; token: string; expiresAt: string }> {
    return this.memberships.invite(tenantId, invitedBy, email, role);
  }
  /** Join from an invitation with a new login for the invited address (works with sign-up off). */
  joinByInvitation(input: {
    token: string;
    displayName: string;
    password: string;
  }): Promise<{ session: Session; token: string; tenantId: string }> {
    return this.accounts.joinByInvitation(input);
  }

  /** The workspace and address of a valid invitation, for the invitation page. */
  previewInvitation(token: string): Promise<{ workspaceName: string; email: string }> {
    return this.memberships.previewInvitation(token);
  }

  acceptInvitation(token: string, user: User): Promise<Membership> {
    return this.memberships.accept(token, user);
  }
  members(tenantId: string): Promise<{ user: User; role: Role }[]> {
    return this.memberships.members(tenantId);
  }
  setRole(tenantId: string, userId: string, to: Role | undefined): Promise<{ from: Role }> {
    return this.memberships.setRole(tenantId, userId, to);
  }

  // Agents
  createAgent(input: {
    tenantId: string;
    userId: string;
    name: string;
    role: Role;
    expiresAt?: string;
  }): Promise<{ agent: Agent; token: string }> {
    return this.agentStore.create(input);
  }
  authenticateAgent(token: string): Promise<Agent> {
    return this.agentStore.authenticate(token);
  }
  agents(tenantId: string, userId?: string): Promise<Agent[]> {
    return this.agentStore.list(tenantId, userId);
  }
  revokeAgent(tenantId: string, agentId: string): Promise<void> {
    return this.agentStore.revoke(tenantId, agentId);
  }

  // Password reset
  requestPasswordReset(email: string): Promise<{ token: string; user: User } | undefined> {
    return this.resets.request(email);
  }
  resetPassword(token: string, password: string): Promise<void> {
    return this.resets.complete(token, password);
  }

  // Two-factor sign-in
  beginMfa(userId: string): Promise<{ secret: string; uri: string }> {
    return this.twoFactor.begin(userId);
  }
  enableMfa(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    return this.twoFactor.enable(userId, code);
  }
  disableMfa(userId: string, password: string, code: string): Promise<void> {
    return this.twoFactor.disable(userId, password, code);
  }
  completeMfa(challenge: string, code: string): Promise<{ session: Session; token: string }> {
    return this.twoFactor.complete(challenge, code);
  }

  // Single sign-on
  signInExternal(
    input: ExternalIdentity,
    options: { allowNewAccounts?: boolean } = {},
  ): Promise<{ session: Session; token: string; created: boolean }> {
    return this.signOn.signIn(input, options);
  }
}
