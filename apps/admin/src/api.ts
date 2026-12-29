/** The operator console's API (ADR 0031): same origin, a session cookie, and the console header on changes. */
import type { InterfaceManifest } from '@ew/shared/contracts';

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
  readonly closing: { readonly requestedAt: string; readonly dueAt: string } | null;
}

export interface Account {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly createdAt: string;
  readonly locked: boolean;
  readonly mfa: boolean;
  readonly hasPassword: boolean;
  readonly workspaces: number;
  readonly lastSeenAt: string | null;
  readonly pausedUntil: string | null;
}

export interface AccountDetail {
  readonly account: Account;
  readonly memberships: readonly { readonly tenantId: string; readonly name: string; readonly role: string }[];
  readonly activeSessions: number;
  readonly providers: readonly string[];
  readonly activity: readonly LogEntry[];
}

export interface Member {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
}

export interface Switch {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly perWorkspace: boolean;
  readonly enabled: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly optIn: boolean;
  readonly offIn: readonly { readonly tenantId: string; readonly name: string }[];
  readonly onIn: readonly { readonly tenantId: string; readonly name: string }[];
}

export interface Announcement {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tone: 'info' | 'attention';
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly state: 'scheduled' | 'showing' | 'over';
}

export interface Health {
  readonly checkedAt: string;
  readonly database: {
    readonly ok: boolean;
    readonly migrations: number;
    readonly latestMigration: string | null;
    readonly sizeBytes: number;
    readonly latencyMs: number;
  };
  readonly events: { readonly waiting: number; readonly oldestSeconds: number; readonly retrying: number; readonly dead: number };
  readonly workflows: { readonly failed24h: number; readonly running: number; readonly waiting: number };
  readonly permissions: { readonly queued: number };
  readonly workspaces: { readonly total: number; readonly suspended: number; readonly closing: number; readonly deleted: number };
  readonly rates: { readonly newestDay: string | null };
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

/** A connector definition as the console handles it (the full shape is checked by the server). */
export interface ConnectorParam {
  readonly key: string;
  readonly label: string;
  readonly type?: string;
  readonly required?: boolean;
  readonly description?: string;
  readonly placeholder?: string;
}
export interface ConnectorDefinition {
  readonly key: string;
  readonly version: string;
  readonly name: string;
  readonly summary: string;
  readonly description?: string;
  readonly category?: string;
  readonly logo?: string;
  readonly accent?: string;
  readonly environments?: readonly { key: string; name: string }[];
  readonly fields?: readonly ConnectorParam[];
  readonly auth: { readonly type: string };
  readonly permissions?: readonly { key: string; name: string; description?: string }[];
  readonly actions?: readonly { key: string; name: string; kind?: string; description?: string; input?: readonly ConnectorParam[] }[];
  readonly triggers?: readonly { key: string; name: string }[];
  readonly test?: unknown;
  readonly [more: string]: unknown;
}
export interface ConnectorIssue {
  readonly path: string;
  readonly message: string;
}
export interface InterfaceVersion {
  readonly key: string;
  readonly version: string;
  readonly publisher: string;
  readonly bytes: number;
  readonly uploadedAt: string;
  readonly manifest: InterfaceManifest;
}
export type InterfaceStep = 'approve' | 'reject' | 'pull';
export type ConnectorStatus = 'draft' | 'waiting' | 'approved' | 'rejected' | 'pulled';
export interface ConnectorVersion {
  readonly key: string;
  readonly version: string;
  readonly status: ConnectorStatus;
  readonly digest: string;
  readonly publisher: string;
  readonly uploadedAt: string;
  readonly updatedAt: string;
  readonly reviewedAt: string | null;
  readonly reason: string | null;
  readonly test: { ok: boolean; detail: string; at: string; by: string; current: boolean } | null;
  readonly definition: ConnectorDefinition;
}
export interface ConnectorListing {
  readonly key: string;
  readonly name: string;
  readonly summary: string;
  readonly category: string;
  readonly logo?: string;
  readonly accent?: string;
  readonly publisher: string;
  readonly official: boolean;
  readonly featured: boolean;
  readonly published: string | null;
  readonly newest: { readonly version: string; readonly status: ConnectorStatus };
  readonly signIn: string;
  readonly oauthApp: { readonly clientId: string; readonly updatedAt: string } | null;
}
export interface TrialSettings {
  environment?: string;
  fields?: Record<string, string>;
  secrets?: Record<string, string>;
  accessToken?: string;
}
export type TrialRun = { kind: 'test' } | { kind: 'action'; action: string; input: Record<string, unknown> };
export interface TrialResult {
  readonly ok: boolean;
  readonly detail: string;
  readonly status?: number;
  readonly data?: unknown;
}

const enc = encodeURIComponent;

export class ConsoleApi {
  constructor(private readonly fetchImpl: Fetch = (url, init) => fetch(url, init)) {}

  private async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const writes = method !== 'GET';
    const res = await this.fetchImpl(path, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(writes ? { 'content-type': 'application/json', 'x-ew-staff': '1' } : {}),
      },
      ...(writes ? { body: JSON.stringify(body ?? {}) } : {}),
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
  members = async (id: string): Promise<Member[]> =>
    (await this.request<{ members: Member[] }>('GET', `/v1/clients/${enc(id)}/ownership`)).members;
  transferOwnership = (id: string, input: { userId: string; demoteOthers: boolean; reason: string; code: string }): Promise<void> =>
    this.request('POST', `/v1/clients/${enc(id)}/ownership`, input);
  myAccess = async (): Promise<Grant[]> => (await this.request<{ access: Grant[] }>('GET', '/v1/access/mine')).access;

  // Customer accounts
  accounts = async (search: string): Promise<Account[]> =>
    (await this.request<{ accounts: Account[] }>('GET', `/v1/accounts${search ? `?search=${enc(search)}` : ''}`)).accounts;
  account = (id: string): Promise<AccountDetail> => this.request('GET', `/v1/accounts/${enc(id)}`);
  accountAction = (
    id: string,
    action: 'end-sessions' | 'send-reset' | 'reset-two-factor' | 'lock' | 'unlock',
    reason: string,
    code?: string,
  ): Promise<AccountDetail> =>
    this.request('POST', `/v1/accounts/${enc(id)}/${action}`, { reason, ...(code !== undefined ? { code } : {}) });

  // Platform
  switches = async (): Promise<Switch[]> => (await this.request<{ switches: Switch[] }>('GET', '/v1/platform/switches')).switches;
  setSwitch = async (key: string, enabled: boolean, reason: string, code?: string): Promise<Switch[]> =>
    (
      await this.request<{ switches: Switch[] }>('POST', `/v1/platform/switches/${enc(key)}`, {
        enabled,
        reason,
        ...(code ? { code } : {}),
      })
    ).switches;
  setWorkspaceSwitch = async (key: string, tenantId: string, enabled: boolean | null, reason: string): Promise<Switch[]> =>
    (
      await this.request<{ switches: Switch[] }>('POST', `/v1/platform/switches/${enc(key)}/workspaces/${enc(tenantId)}`, {
        enabled,
        reason,
      })
    ).switches;
  announcements = async (): Promise<Announcement[]> =>
    (await this.request<{ announcements: Announcement[] }>('GET', '/v1/platform/announcements')).announcements;
  announce = (input: {
    title: string;
    body: string;
    tone: 'info' | 'attention';
    startsAt?: string;
    endsAt?: string | null;
    reason: string;
  }): Promise<unknown> => this.request('POST', '/v1/platform/announcements', input);
  endAnnouncement = (id: string, reason: string): Promise<unknown> =>
    this.request('POST', `/v1/platform/announcements/${enc(id)}/end`, { reason });
  health = (): Promise<Health> => this.request('GET', '/v1/platform/health');

  // Modules
  interfaces = async (status: VersionStatus): Promise<InterfaceVersion[]> =>
    (await this.request<{ versions: InterfaceVersion[] }>('GET', `/v1/interfaces?status=${status}`)).versions;
  reviewInterface = (key: string, version: string, step: InterfaceStep, reason: string): Promise<void> =>
    this.request('POST', `/v1/interfaces/${key}/${version}/${step}`, { reason });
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

  // Connectors (ADR 0039)
  connectors = async (): Promise<ConnectorListing[]> =>
    (await this.request<{ connectors: ConnectorListing[] }>('GET', '/v1/connectors')).connectors;
  connector = (key: string): Promise<{ listing: ConnectorListing; versions: ConnectorVersion[] }> =>
    this.request('GET', `/v1/connectors/${enc(key)}`);
  connectorQueue = async (status: ConnectorStatus): Promise<ConnectorVersion[]> =>
    (await this.request<{ versions: ConnectorVersion[] }>('GET', `/v1/connectors/review?status=${status}`)).versions;
  checkConnector = (definition: unknown): Promise<{ issues: ConnectorIssue[] }> =>
    this.request('POST', '/v1/connectors/check', { definition });
  importApi = (source: { text: string } | { url: string }): Promise<{ definition: ConnectorDefinition; operations: unknown[] }> =>
    this.request('POST', '/v1/connectors/import', source);
  readConnectorFile = async (text: string): Promise<ConnectorDefinition> =>
    (await this.request<{ definition: ConnectorDefinition }>('POST', '/v1/connectors/file', { text })).definition;
  saveConnectorDraft = (definition: unknown, reason: string): Promise<ConnectorVersion> =>
    this.request('POST', '/v1/connectors/drafts', { definition, reason });
  deleteConnectorDraft = (key: string, version: string, reason: string): Promise<void> =>
    this.request('DELETE', `/v1/connectors/${enc(key)}/${enc(version)}`, { reason });
  testConnector = (key: string, version: string, settings: TrialSettings, run: TrialRun): Promise<TrialResult> =>
    this.request('POST', `/v1/connectors/${enc(key)}/${enc(version)}/test`, { settings, run });
  connectorStep = (
    key: string,
    version: string,
    step: 'publish' | 'approve' | 'reject' | 'pull',
    reason: string,
    code?: string,
  ): Promise<void> =>
    this.request('POST', `/v1/connectors/${enc(key)}/${enc(version)}/${step}`, { reason, ...(code !== undefined ? { code } : {}) });
  featureConnector = (key: string, featured: boolean, reason: string): Promise<void> =>
    this.request('POST', `/v1/connectors/${enc(key)}/feature`, { featured, reason });
  setOauthApp = (key: string, clientId: string, clientSecret: string | undefined, reason: string): Promise<void> =>
    this.request('PUT', `/v1/connectors/${enc(key)}/oauth-app`, { clientId, ...(clientSecret ? { clientSecret } : {}), reason });
  removeOauthApp = (key: string, reason: string): Promise<void> =>
    this.request('DELETE', `/v1/connectors/${enc(key)}/oauth-app`, { reason });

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
