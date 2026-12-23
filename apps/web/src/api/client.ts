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

export interface SessionInfo {
  readonly token: string;
  readonly expiresAt: string;
  readonly user: User;
  readonly workspaceId?: string;
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export class ApiClient {
  constructor(
    private readonly getToken: () => string | undefined,
    private readonly onUnauthenticated: () => void,
    private readonly fetchImpl: Fetch = (i, init) => fetch(i, init),
    private readonly base = '',
  ) {}

  async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const token = this.getToken();
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json: unknown = undefined;
    if (text !== '') {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    if (!res.ok) {
      const e = (json ?? {}) as { code?: string; message?: string; details?: Record<string, unknown> };
      const err = new ApiError(e.code ?? 'INTERNAL', e.message ?? `The server answered ${String(res.status)}`, res.status, e.details ?? {});
      if (err.code === 'UNAUTHENTICATED' && token !== undefined) this.onUnauthenticated();
      throw err;
    }
    return json as T;
  }

  /** Run a workspace command and return its result. */
  async command<T>(workspaceId: string, name: string, input: unknown = {}): Promise<T> {
    const r = await this.request<{ result: T }>('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/commands/${name}`, input);
    return r.result;
  }

  signIn(email: string, password: string): Promise<SessionInfo> {
    return this.request('POST', '/v1/auth/sign-in', { email, password });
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

  acceptInvitation(token: string): Promise<unknown> {
    return this.request('POST', '/v1/auth/invitations/accept', { token });
  }
}

/** A message for people: what went wrong and, where the server said, why. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const report = e.details['report'] as { issues?: { severity: string; message: string }[] } | undefined;
    const issues = report?.issues?.filter((i) => i.severity === 'error').map((i) => i.message) ?? [];
    return issues.length > 0 ? `${e.message}: ${issues.join('; ')}` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
