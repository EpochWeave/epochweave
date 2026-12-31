/**
 * The web app talks to the platform through the same commands as every other client:
 * POST /v1/workspaces/:id/commands/<name>. Errors arrive as { code, message, details? }.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Membership {
  readonly tenantId: string;
  readonly workspaceName: string;
  readonly role: string;
}

export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
}

/** A finished sign-in. The token itself stays in an HTTP-only cookie the page cannot read. */
export interface SessionInfo {
  readonly expiresAt: string;
  readonly user: User;
  readonly workspaceId?: string;
}

export interface Announcement {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tone: 'info' | 'attention';
  readonly startsAt: string;
  readonly endsAt: string | null;
}

/** Signing in with two-factor on: the password opened a challenge a code answers. */
export interface MfaChallenge {
  readonly mfaRequired: true;
  readonly challenge: string;
}

export interface AccountInfo {
  readonly user: User;
  readonly hasPassword: boolean;
  readonly mfa: boolean;
  readonly providers: string[];
}

export interface SessionRow {
  readonly id: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly userAgent?: string;
  readonly lastSeenAt?: string;
  readonly current: boolean;
}

export interface PublisherInfo {
  readonly id: string;
  readonly name: string;
  readonly verified: boolean;
  readonly keys: { keyId: string; addedAt: string; revoked: boolean }[];
  readonly members: { id: string; email: string; name: string }[];
}

export interface ModulePermissionsInfo {
  readonly objects: string[];
  readonly changes: string[];
  readonly extensions: { id: string; point: string; object?: string; reads: string[] }[];
  readonly requires: string[];
  readonly listens: string[];
  readonly publishes: string[];
}

export interface RegistryVersion {
  readonly key: string;
  readonly version: string;
  readonly name: string;
  readonly publisher: string;
  readonly status: 'waiting' | 'approved' | 'rejected' | 'pulled';
  readonly digest: string;
  readonly uploadedAt: string;
  readonly reviewedAt: string | null;
  readonly reason: string | null;
  readonly report: { ok: boolean; issues: { severity: string; message: string }[] };
  readonly permissions: ModulePermissionsInfo;
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const commandPath = (workspaceId: string, name: string): string => `/v1/workspaces/${encodeURIComponent(workspaceId)}/commands/${name}`;

function jsonIn(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export class ApiClient {
  constructor(
    private readonly signedIn: () => boolean,
    private readonly onUnauthenticated: () => void,
    private readonly fetchImpl: Fetch = (i, init) => fetch(i, init),
    private readonly base = '',
  ) {}

  private async send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-ew-session': 'cookie',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) this.refuse(jsonIn(await res.text()), res.status);
    return res;
  }

  private refuse(answer: unknown, status: number): never {
    const e = (answer ?? {}) as { code?: string; message?: string; details?: Record<string, unknown> };
    const err = new ApiError(e.code ?? 'INTERNAL', e.message ?? `The server answered ${String(status)}`, status, e.details ?? {});
    if (err.code === 'UNAUTHENTICATED' && this.signedIn()) this.onUnauthenticated();
    throw err;
  }

  async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    return jsonIn(await (await this.send(method, path, body)).text()) as T;
  }

  async command<T>(workspaceId: string, name: string, input: unknown = {}): Promise<T> {
    const r = await this.request<{ result: T }>('POST', commandPath(workspaceId, name), input);
    return r.result;
  }

  /** A command that says how far it is while it works. */
  async liveCommand<T>(workspaceId: string, name: string, input: unknown, onPart: (part: Record<string, unknown>) => void): Promise<T> {
    const res = await this.send('POST', `${commandPath(workspaceId, name)}/live`, input);
    const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
      const lines = (rest + (value ?? '')).split('\n');
      rest = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        const said = jsonIn(line) as { part?: Record<string, unknown>; result?: T; error?: unknown } | undefined;
        if (said?.part) onPart(said.part);
        else if (said && 'error' in said) this.refuse(said.error, res.status);
        else if (said) return said.result as T;
      }
      if (done) throw new ApiError('INTERNAL', 'The connection was lost before the answer was complete. Try again.', 0);
    }
  }

  signIn(email: string, password: string): Promise<SessionInfo | MfaChallenge> {
    return this.request('POST', '/v1/auth/sign-in', { email, password });
  }

  signInMfa(challenge: string, code: string): Promise<SessionInfo> {
    return this.request('POST', '/v1/auth/sign-in/mfa', { challenge, code });
  }

  requestPasswordReset(email: string): Promise<{ sent: true }> {
    return this.request('POST', '/v1/auth/password-reset/request', { email });
  }

  resetPassword(token: string, password: string): Promise<void> {
    return this.request('POST', '/v1/auth/password-reset/complete', { token, password });
  }

  account(): Promise<AccountInfo> {
    return this.request('GET', '/v1/auth/account');
  }

  rename(displayName: string): Promise<{ user: User }> {
    return this.request('POST', '/v1/auth/account', { displayName });
  }

  changePassword(current: string, password: string): Promise<void> {
    return this.request('POST', '/v1/auth/account/password', { current, password });
  }

  async sessions(): Promise<SessionRow[]> {
    return (await this.request<{ sessions: SessionRow[] }>('GET', '/v1/auth/sessions')).sessions;
  }

  endSession(id: string): Promise<void> {
    return this.request('POST', `/v1/auth/sessions/${encodeURIComponent(id)}/end`);
  }

  endOtherSessions(): Promise<void> {
    return this.request('POST', '/v1/auth/sessions/end-others');
  }

  mfaSetup(): Promise<{ secret: string; uri: string }> {
    return this.request('POST', '/v1/auth/mfa/setup');
  }

  mfaEnable(code: string): Promise<{ recoveryCodes: string[] }> {
    return this.request('POST', '/v1/auth/mfa/enable', { code });
  }

  mfaDisable(password: string, code: string): Promise<void> {
    return this.request('POST', '/v1/auth/mfa/disable', { password, code });
  }

  /** Whether public sign-up is open (EpochWeave can turn it off; invitations still work). */
  async signUpOpen(): Promise<boolean> {
    return (await this.request<{ open: boolean }>('GET', '/v1/auth/sign-up')).open;
  }

  async ssoProviders(): Promise<{ id: string; name: string }[]> {
    return (await this.request<{ providers: { id: string; name: string }[] }>('GET', '/v1/auth/oidc/providers')).providers;
  }

  ssoStart(provider: string, returnTo?: string): Promise<{ url: string }> {
    return this.request('POST', `/v1/auth/oidc/${encodeURIComponent(provider)}/start`, returnTo !== undefined ? { returnTo } : {});
  }

  ssoComplete(provider: string, code: string, state: string): Promise<SessionInfo & { created: boolean; returnTo?: string }> {
    return this.request('POST', `/v1/auth/oidc/${encodeURIComponent(provider)}/callback`, { code, state });
  }

  registryMe(): Promise<{ publishers: PublisherInfo[] }> {
    return this.request('GET', '/v1/registry/me');
  }

  async myVersions(): Promise<RegistryVersion[]> {
    return (await this.request<{ versions: RegistryVersion[] }>('GET', '/v1/registry/versions/mine')).versions;
  }

  addPublisherKey(publisherId: string, publicKey: string): Promise<{ keyId: string }> {
    return this.request('POST', `/v1/registry/publishers/${encodeURIComponent(publisherId)}/keys`, { publicKey });
  }

  revokePublisherKey(publisherId: string, keyId: string): Promise<void> {
    return this.request('POST', `/v1/registry/publishers/${encodeURIComponent(publisherId)}/keys/${encodeURIComponent(keyId)}/revoke`);
  }

  createPublishingToken(publisherId: string, name: string): Promise<{ token: string }> {
    return this.request('POST', `/v1/registry/publishers/${encodeURIComponent(publisherId)}/tokens`, { name });
  }

  createWorkspace(name: string): Promise<Membership> {
    return this.request('POST', '/v1/auth/workspaces', { name });
  }

  signUp(input: { email: string; password: string; displayName: string; workspaceName: string }): Promise<SessionInfo> {
    return this.request('POST', '/v1/auth/sign-up', input);
  }

  signOut(): Promise<void> {
    return this.request('POST', '/v1/auth/sign-out');
  }

  me(): Promise<{ user: User; workspaces: Membership[] }> {
    return this.request('GET', '/v1/auth/me');
  }

  /** Notices from EpochWeave, such as planned maintenance. */
  announcements(): Promise<{ announcements: Announcement[] }> {
    return this.request('GET', '/v1/announcements');
  }

  /** Everything in the workspace as one JSON file, or the files of its records as one ZIP (owners only). */
  async exportWorkspace(workspaceId: string, what: 'data' | 'files' = 'data'): Promise<Blob> {
    const res = await this.fetchImpl(
      `${this.base}/v1/workspaces/${encodeURIComponent(workspaceId)}/export${what === 'files' ? '/files' : ''}`,
      {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'x-ew-session': 'cookie' },
      },
    );
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      throw new ApiError(e.code ?? 'INTERNAL', e.message ?? `The server answered ${String(res.status)}`, res.status, {});
    }
    return res.blob();
  }

  /** The workspace and invited address of a valid invitation; anyone holding the link may ask. */
  previewInvitation(token: string): Promise<{ workspaceName: string; email: string }> {
    return this.request('GET', `/v1/auth/invitations/${encodeURIComponent(token)}`);
  }

  /** Join from an invitation with a new login for the invited address (works with sign-up off). */
  joinByInvitation(input: { token: string; displayName: string; password: string }): Promise<SessionInfo> {
    return this.request('POST', '/v1/auth/invitations/join', input);
  }

  acceptInvitation(token: string): Promise<unknown> {
    return this.request('POST', '/v1/auth/invitations/accept', { token });
  }
}

/** A message for people: what went wrong and, where the server said, why. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const report = e.details['report'] as { issues?: { severity: string; message: string }[] } | undefined;
    const issues = report?.issues?.filter((i) => i.severity === 'error').map((i) => i.message) ?? [];
    if (issues.length > 0) return `${e.message}: ${issues.join('; ')}`;
    // One wrong value is said in its own words: the person knows which one they just typed.
    const input = e.details['input'] as { message: string }[] | undefined;
    return input?.length === 1 ? (input[0]?.message ?? e.message) : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
