import type { ResolvedMetadata } from '../src/domain/metadata';
import type { RecordJson } from '../src/domain/values';

/** An in-memory stand-in for the platform's command endpoint, recording every call. */
export class FakeApi {
  readonly calls: { name: string; input: Record<string, unknown> }[] = [];
  records: RecordJson[] = [];
  capabilities: string[] = ['manageMetadata', 'manageMembers', 'manageRoles', 'manageConnections', 'manageViews'];
  canCreate: string[] = ['crm.deal'];

  constructor(public metadata: ResolvedMetadata) {}

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const m = /\/v1\/workspaces\/[^/]+\/commands\/([\w.]+)$/.exec(url);
    if (!m) return json(404, { code: 'NOT_FOUND', message: 'No route' });
    const name = m[1] ?? '';
    const input = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Record<string, unknown>;
    this.calls.push({ name, input });
    await Promise.resolve();
    const result = this.handle(name, input);
    return result instanceof Response ? result : json(200, { result });
  };

  private handle(name: string, i: Record<string, unknown>): unknown {
    const now = '2026-12-23T10:00:00.000Z';
    const actor = { type: 'user', id: 'u1' };
    switch (name) {
      case 'metadata.resolved':
        return this.metadata;
      case 'workspace.myAccess':
        return { capabilities: this.capabilities, canCreate: this.canCreate };
      case 'workspace.settings':
        return { name: 'Kilimo Traders', timeZone: 'Africa/Nairobi' };
      case 'records.list':
        return { records: this.records.filter((r) => r.object === i['object']) };
      case 'records.get':
        return this.records.find((r) => r.id === i['id']) ?? json(404, { code: 'NOT_FOUND', message: 'No such record' });
      case 'records.create': {
        const r: RecordJson = {
          id: String(i['id']),
          object: String(i['object']),
          version: 1,
          createdAt: now,
          updatedAt: now,
          createdBy: actor,
          updatedBy: actor,
          values: { status: 'open', ...(i['values'] as object) },
        };
        this.records.push(r);
        return r;
      }
      case 'records.transitions':
        return [
          { field: 'status', event: 'qualify', label: 'Qualify', from: 'open', to: 'qualified', allowed: true, reasons: [] },
          { field: 'status', event: 'win', from: 'open', to: 'won', allowed: false, reasons: ['Add an amount first'] },
        ];
      case 'records.transition': {
        const r = this.records.find((x) => x.id === i['id']);
        if (!r) return json(404, { code: 'NOT_FOUND', message: 'No such record' });
        const next = { ...r, version: r.version + 1, values: { ...r.values, status: 'qualified' } };
        this.records = this.records.map((x) => (x.id === r.id ? next : x));
        return next;
      }
      case 'records.history':
      case 'members.list':
      case 'metadata.history':
        return [];
      case 'metadata.apply':
        return { version: this.metadata.version + 1, report: { ok: true, issues: [] } };
      default:
        return json(400, { code: 'UNKNOWN_COMMAND', message: name });
    }
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
