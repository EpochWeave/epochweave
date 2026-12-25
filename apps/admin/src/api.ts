/** The operator console's API (ADR 0031): same origin, a session cookie, and the console header on changes. */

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

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const problems = e.details['problems'];
    return Array.isArray(problems) && problems.length > 0 ? `${e.message}: ${problems.map(String).join('; ')}` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type StaffRole = 'owner' | 'reviewer' | 'support' | 'operations';

export interface StaffMember {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly roles: readonly StaffRole[];
  readonly status: 'invited' | 'active' | 'suspended';
  readonly twoFactor: boolean;
  readonly createdAt: string;
  readonly lastSignInAt?: string;
}

export interface Me {
  readonly staff: StaffMember;
  readonly capabilities: readonly string[];
  readonly roles: readonly StaffRole[];
  readonly grantHours: readonly number[];
}

export interface Client {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly ownerEmail: string | null;
  readonly ownerName: string | null;
  readonly members: number;
  readonly currency: string;
  readonly timeZone: string;
  readonly sandboxes: number;
  readonly customizations: number;
  readonly modules: readonly { readonly key: string; readonly version: string }[];
  readonly metadataVersion: number;
  readonly failedRuns7d: number;
  readonly openAccess: number;
  readonly sandboxOf: string | null;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
}

export interface Grant {
  readonly id: string;
  readonly tenantId: string;
  readonly staffId: string;
  readonly staffName: string;
  readonly reason: string;
  readonly hours: number;
  readonly status: 'requested' | 'approved' | 'declined' | 'ended' | 'expired';
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly expiresAt?: string;
  readonly workspaceName?: string;
}

export interface LogEntry {
  readonly seq: number;
  readonly at: string;
  readonly staffId: string | null;
  readonly staffName: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly tenantId: string | null;
  readonly reason: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly ip: string | null;
  readonly hash: string;
  /** The workspace, staff member, publisher or module the entry is about, by name. */
  readonly targetName?: string | null;
}

export interface Note {
  readonly id: string;
  readonly staffName: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface Setup {
  readonly metadataVersion: number;
  readonly objects: readonly {
    readonly key: string;
    readonly label: string;
    readonly module: string | null;
    readonly fields: readonly { readonly key: string; readonly type: string }[];
  }[];
  readonly components: readonly { readonly type: string; readonly count: number }[];
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
  readonly customizations: number;
}

export interface Run {
  readonly id: string;
  readonly workflow: string;
  readonly status: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: { readonly step?: string; readonly code: string; readonly message: string };
}

export interface Permissions {
  readonly objects: string[];
  readonly changes: string[];
  readonly extensions: { readonly id: string; readonly point: string; readonly object?: string; readonly reads: string[] }[];
  readonly requires: string[];
  readonly listens: string[];
  readonly publishes: string[];
}

export type VersionStatus = 'waiting' | 'approved' | 'rejected' | 'pulled';

export interface Version {
  readonly key: string;
  readonly version: string;
  readonly name: string;
  readonly publisher: string;
  readonly status: VersionStatus;
  readonly digest: string;
  readonly uploadedAt: string;
  readonly reviewedAt: string | null;
  readonly reason: string | null;
  readonly report: { readonly ok: boolean; readonly issues: readonly { readonly severity: string; readonly message: string }[] };
  readonly permissions: Permissions;
  readonly featured: boolean;
  readonly summary: string | null;
  readonly description: string;
  readonly categories: readonly string[];
}

export interface QueueItem extends Version {
  readonly verified: boolean;
  readonly change: {
    readonly against: string | null;
    readonly added: number;
    readonly changed: number;
    readonly removed: number;
    readonly newPermissions: readonly string[];
  };
}

export interface DiffEntry {
  readonly id: string;
  readonly type: string;
  readonly label: string;

}

export interface Diff {
  readonly against: string | null;
  readonly added: DiffEntry[];
  readonly removed: DiffEntry[];
  readonly changed: DiffEntry[];
  readonly unchanged: number;
  readonly examples: number;
  readonly newPermissions: string[];
}

export interface Publisher {
  readonly id: string;
  readonly name: string;
  readonly verified: boolean;
  readonly endorsements: number;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
  readonly keys: readonly { readonly keyId: string; readonly addedAt: string; readonly revoked: boolean }[];
  readonly members: readonly { readonly id: string; readonly email: string; readonly name: string }[];
}

const enc = encodeURIComponent;

export class ConsoleApi {
  constructor(private readonly fetchImpl: Fetch = (url, init) => fetch(url, init)) {}

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(path, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(method === 'POST' ? { 'content-type': 'application/json', 'x-ew-staff': '1' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch {
      data = text;
    }
    if (!res.ok) {
      const e = (data ?? {}) as { code?: string; message?: string; details?: Record<string, unknown> };
      throw new ApiError(e.code ?? 'INTERNAL', e.message ?? `The console answered ${String(res.status)}`, res.status, e.details ?? {});
    }
    return data as T;
  }

  // Session
  me = (): Promise<Me> => this.request('GET', '/v1/me');
  signIn = (email: string, password: string): Promise<{ challenge: string }> =>
    this.request('POST', '/v1/auth/sign-in', { email, password });
  verify = (challenge: string, code: string): Promise<{ staff: StaffMember }> =>
    this.request('POST', '/v1/auth/verify', { challenge, code });
  signOut = (): Promise<void> => this.request('POST', '/v1/auth/sign-out');
  inviteDetails = (token: string): Promise<{ email: string; name: string; secret: string; uri: string }> =>
    this.request('POST', '/v1/invites/details', { token });
  acceptInvite = (token: string, password: string, code: string): Promise<{ staff: StaffMember }> =>
    this.request('POST', '/v1/invites/accept', { token, password, code });

  // Clients
  clients = async (search: string): Promise<Client[]> =>
    (await this.request<{ clients: Client[] }>('GET', `/v1/clients${search ? `?search=${enc(search)}` : ''}`)).clients;
  client = (id: string): Promise<{ client: Client; notes: Note[]; access: Grant[]; activity: LogEntry[] }> =>
    this.request('GET', `/v1/clients/${enc(id)}`);
  addNote = (id: string, body: string): Promise<Note> => this.request('POST', `/v1/clients/${enc(id)}/notes`, { body });
  suspend = (id: string, reason: string, code: string): Promise<{ client: Client }> =>
    this.request('POST', `/v1/clients/${enc(id)}/suspend`, { reason, code });
  restore = (id: string, reason: string): Promise<{ client: Client }> => this.request('POST', `/v1/clients/${enc(id)}/restore`, { reason });
  requestAccess = (id: string, reason: string, hours: number): Promise<{ access: Grant }> =>
    this.request('POST', `/v1/clients/${enc(id)}/access`, { reason, hours });
  setup = async (id: string): Promise<Setup> => (await this.request<{ setup: Setup }>('GET', `/v1/clients/${enc(id)}/setup`)).setup;
  runs = async (id: string, status?: string): Promise<Run[]> =>
    (await this.request<{ runs: Run[] }>('GET', `/v1/clients/${enc(id)}/runs${status ? `?status=${enc(status)}` : ''}`)).runs;
  myAccess = async (): Promise<Grant[]> => (await this.request<{ access: Grant[] }>('GET', '/v1/access/mine')).access;

  // Modules
  queue = async (status: VersionStatus | 'featured'): Promise<QueueItem[]> =>
    (await this.request<{ versions: QueueItem[] }>('GET', `/v1/modules/review?status=${status}`)).versions;
  version = (
    key: string,
    version: string,
  ): Promise<{ version: Version; diff: Diff; history: Version[]; installs: number; publisher: Publisher | null }> =>
    this.request('GET', `/v1/modules/${enc(key)}/${enc(version)}`);
  review = (key: string, version: string, action: 'approve' | 'reject' | 'pull', reason: string, code?: string): Promise<void> =>
    this.request('POST', `/v1/modules/${enc(key)}/${enc(version)}/${action}`, { reason, ...(code !== undefined ? { code } : {}) });
  feature = (key: string, featured: boolean, reason: string): Promise<void> =>
    this.request('POST', `/v1/modules/${enc(key)}/feature`, { featured, reason });

  // Publishers
  publishers = async (): Promise<Publisher[]> => (await this.request<{ publishers: Publisher[] }>('GET', '/v1/publishers')).publishers;
  publisher = (id: string): Promise<{ publisher: Publisher; versions: Version[]; activity: LogEntry[] }> =>
    this.request('GET', `/v1/publishers/${enc(id)}`);
  invitePublisher = (name: string, ownerEmail: string, reason: string): Promise<{ publisher: Publisher }> =>
    this.request('POST', '/v1/publishers', { name, ownerEmail, reason });
  publisherAction = (
    id: string,
    action: 'endorse' | 'unverify' | 'suspend' | 'restore',
    reason: string,
    code?: string,
  ): Promise<{ publisher: Publisher }> =>
    this.request('POST', `/v1/publishers/${enc(id)}/${action}`, { reason, ...(code !== undefined ? { code } : {}) });
  revokeKey = (id: string, keyId: string, reason: string, code: string): Promise<void> =>
    this.request('POST', `/v1/publishers/${enc(id)}/keys/${enc(keyId)}/revoke`, { reason, code });

  // Staff
  staff = async (): Promise<StaffMember[]> => (await this.request<{ staff: StaffMember[] }>('GET', '/v1/staff')).staff;
  inviteStaff = (input: {
    email: string;
    name: string;
    roles: StaffRole[];
    reason: string;
    code: string;
  }): Promise<{ staff: StaffMember; inviteLink: string }> => this.request('POST', '/v1/staff', input);
  staffAction = (
    id: string,
    action: 'roles' | 'suspend' | 'restore' | 'reset-two-factor',
    input: { reason: string; code: string; roles?: StaffRole[] },
  ): Promise<{ staff: StaffMember; inviteLink?: string }> => this.request('POST', `/v1/staff/${enc(id)}/${action}`, input);

  // Log
  log = async (filter: { staff?: string; workspace?: string; action?: string; before?: number }): Promise<LogEntry[]> => {
    const q = new URLSearchParams(
      Object.entries(filter)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return (await this.request<{ entries: LogEntry[] }>('GET', `/v1/log${q ? `?${q}` : ''}`)).entries;
  };
  verifyLog = (): Promise<{ ok: boolean; entries: number; brokenAt?: number; problem?: string }> => this.request('GET', '/v1/log/verify');
}
