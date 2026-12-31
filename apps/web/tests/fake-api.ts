import type { ResolvedMetadata } from '../src/shared/metadata/metadata';
import type { FileLinks, StoredFile } from '../src/shared/format/files';
import type { RecordJson } from '../src/shared/format/values';

const arrived = (id: string): StoredFile => ({
  id,
  name: id,
  type: id.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf',
  size: 2048,
});

/** An in-memory stand-in for the platform's command endpoint, recording every call. */
export class FakeApi {
  readonly calls: { name: string; input: Record<string, unknown> }[] = [];
  records: RecordJson[] = [];
  roles: { key: string; label: string }[] = [];
  /** What trying a workflow gives back (workflows.try). */
  tried: Record<string, unknown> = {};
  /** Records deleted, newest last, each with when. */
  deleted: { record: RecordJson; deletedAt: string }[] = [];
  capabilities: string[] = ['manageMetadata', 'manageMembers', 'manageRoles', 'manageConnections', 'manageViews'];
  canCreate: string[] = ['crm.deal'];
  closed: string[] = [];
  /** What every record lets you do (records.access). */
  recordRights = { update: true, delete: true };

  personalViews: { id: string; version: number; props: unknown }[] = [];
  blueprint = {
    summary: 'Leases of flats to tenants.',
    objects: [
      {
        name: 'Lease',
        plural: 'Leases',
        fields: [{ name: 'Unit', type: 'text', required: true }],
        statusFlow: {
          name: 'Stages',
          start: 'Draft',
          states: [{ name: 'Draft' }, { name: 'Signed', final: true }],
          moves: [{ name: 'Sign', from: 'Draft', to: 'Signed' }],
        },
      },
    ],
    scenarios: [
      {
        name: 'A lease is signed',
        steps: [
          { do: 'create', object: 'Lease', as: 'lease', values: { Unit: '4B' } },
          { do: 'move', record: 'lease', move: 'Sign' },
        ],
      },
    ],
  };

  /** Workspace settings (ADR 0025), as workspace.settings returns them. */
  settings: Record<string, unknown> = {
    name: 'Kilimo Traders',
    timeZone: 'Africa/Nairobi',
    business: {},
    locale: {
      timeZone: 'Africa/Nairobi',
      baseCurrency: 'KES',
      currencies: ['USD'],
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      numberFormat: '1,234.56',
      weekStart: 'monday',
      fiscalYearStart: '01-01',
    },
    branding: { palette: { preset: 'epochweave' }, pins: {} },
  };
  prefs: Record<string, unknown> = { theme: 'system', notifyByEmail: true, quiet: [] };
  rates: { from: string; to: string; day: string; rate: string; source: string }[] = [
    { from: 'USD', to: 'KES', day: '2026-12-23', rate: '129.5', source: 'frankfurter' },
  ];
  moduleSettings = [
    {
      module: 'accounting',
      label: 'Accounting',
      settings: [
        {
          id: 'invoiceNumbering',
          name: 'accounting.invoiceNumbering',
          label: 'Invoice numbers',
          group: 'Numbering',
          type: 'pattern',
          default: 'INV-{YYYY}-{####}',
          effective: 'INV-{YYYY}-{####}',
        },
        {
          id: 'defaultTerms',
          name: 'accounting.defaultTerms',
          label: 'Default payment terms (days)',
          group: 'Defaults',
          type: 'number',
          default: '30',
          effective: '30',
        },
      ],
    },
  ];

  constructor(public metadata: ResolvedMetadata) {}

  /** Records of the object that pass the simple filters and search the tests use. */
  private matching(i: Record<string, unknown>): RecordJson[] {
    interface Condition {
      field: string;
      op: string;
      value?: unknown;
    }
    const filters = (i['filter'] as (Condition & { or?: Condition[] })[] | undefined) ?? [];
    const search = typeof i['search'] === 'string' ? i['search'].toLowerCase() : '';
    return this.records.filter(
      (r) =>
        r.object === i['object'] &&
        (search === '' || JSON.stringify(r.values).toLowerCase().includes(search)) &&
        filters.every(({ or = [], ...own }) =>
          [own, ...or].some((f) => {
            const v = r.values[f.field];
            if (f.op === 'in') return (f.value as unknown[]).includes(v);
            if (f.op === 'eq') return v === f.value;
            if (f.op === 'contains') return typeof v === 'string' && v.toLowerCase().includes(String(f.value).toLowerCase());
            return true;
          }),
        ),
    );
  }

  /** Account routes under /v1/auth: answers by path; calls are recorded as `auth:<path>`. */
  auth: Record<string, (input: Record<string, unknown>) => unknown> = {
    me: () => ({ user: { id: 'u1', email: 'amina@shop.test', displayName: 'Amina Otieno' }, workspaces: [] }),
    'oidc/providers': () => ({ providers: [] }),
    'sign-up': () => ({ open: true }),
    account: () => ({
      user: { id: 'u1', email: 'amina@shop.test', displayName: 'Amina Otieno' },
      hasPassword: true,
      mfa: false,
      providers: [],
    }),
    sessions: () => ({
      sessions: [
        {
          id: 's1',
          createdAt: '2026-12-20T08:00:00Z',
          expiresAt: '2027-01-03T08:00:00Z',
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
          current: true,
        },
        {
          id: 's2',
          createdAt: '2026-12-21T08:00:00Z',
          expiresAt: '2027-01-04T08:00:00Z',
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
          current: false,
        },
      ],
    }),
  };

  /** The owners' setup checklist (setup.status); confirmed steps are recorded by setup.confirm. */
  setup = {
    owner: true,
    show: true,
    items: [
      { key: 'name', done: true },
      { key: 'logo', done: false },
      { key: 'place', done: true },
      { key: 'money', done: true },
      { key: 'modules', done: true },
      { key: 'team', done: false },
    ],
    done: 4,
    total: 6,
    confirmed: ['place', 'money'] as string[],
    dismissed: false,
    baseLocked: false,
  };
  /** Approvals by filter (workflows.tasks) and on records (workflows.tasksFor). */
  tasks: Record<string, unknown>[] = [];
  /** Notifications (notifications.list). */
  notices: { id: string; kind: string; title: string; body: string; link?: Record<string, string>; createdAt: string; read: boolean }[] =
    [];
  /** Dashboards: id → stored dashboard, as dashboards.get returns it. */
  dashboards: Record<string, { id: string; props: Record<string, unknown>; shared: boolean; version: number }> = {};
  aiConfigured = true;
  /** What the assistant answers next (assistant.ask), and its stored conversations. */
  assistantAnswers: Record<string, unknown>[] = [];
  threads: { id: string; title: string; updatedAt: string; messages: Record<string, unknown>[] }[] = [];
  /** What the composer suggests from the catalog (composer.suggestModules). */
  moduleSuggestions: unknown[] = [];

  /** Marketplace modules offered besides ours (modules.available). */
  marketplace: Record<string, unknown>[] = [];

  /** Registry routes under /v1/registry: answers by path (query left off); calls recorded as `registry:<path>`. */
  registry: Record<string, (input: Record<string, unknown>) => unknown> = {};

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    if (headers['x-ew-session'] !== 'cookie' || 'authorization' in headers)
      return json(401, { code: 'UNAUTHENTICATED', message: 'The web app signs in with its session cookie only' });
    const g = /\/v1\/registry\/([^?]+)/.exec(url);
    if (g) {
      const path = g[1] ?? '';
      const input = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Record<string, unknown>;
      this.calls.push({ name: `registry:${path}`, input });
      await Promise.resolve();
      const route = this.registry[path];
      if (!route) return new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'No route' }), { status: 404 });
      return json(200, route(input));
    }
    const a = /\/v1\/auth\/(.+)$/.exec(url);
    if (a) {
      const path = a[1] ?? '';
      const input = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Record<string, unknown>;
      this.calls.push({ name: `auth:${path}`, input });
      await Promise.resolve();
      const route = this.auth[path];
      if (!route) return new Response(null, { status: 204 });
      const out = route(input);
      return out instanceof Response ? out : json(200, out);
    }
    if (/\/v1\/announcements$/.test(url)) return json(200, { announcements: this.announcements });
    if (/\/v1\/workspaces\/[^/]+\/export$/.test(url)) {
      this.calls.push({ name: 'export', input: {} });
      return new Response(JSON.stringify({ format: 'epochweave.export/1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    const m = /\/v1\/workspaces\/[^/]+\/commands\/([\w.]+)(\/live)?$/.exec(url);
    if (!m) return json(404, { code: 'NOT_FOUND', message: 'No route' });
    const name = m[1] ?? '';
    const input = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Record<string, unknown>;
    this.calls.push({ name, input });
    await Promise.resolve();
    if (this.suspended !== null) return json(423, { code: 'WORKSPACE_SUSPENDED', message: this.suspended });
    const result = this.handle(name, input);
    if (result instanceof Response) return result;
    if (m[2] === undefined) return json(200, { result });
    const said = [...this.parts, () => Promise.resolve({ result })];
    return new Response(
      new ReadableStream({
        pull: async (c) => {
          const next = said.shift();
          if (next) c.enqueue(new TextEncoder().encode(`${JSON.stringify(await next())}\n`));
          else c.close();
        },
      }),
      { status: 200 },
    );
  };

  /** What a live command says on the way to its result, each when the one before was read. */
  parts: (() => Promise<unknown>)[] = [];

  /** Sandboxes of the workspace, and the one this workspace is a copy of (null: a real workspace). */
  sandboxes: {
    id: string;
    name: string;
    createdAt: string;
    createdBy: { id: string; name: string };
    copiedRecords: boolean;
    promotedAt: string | null;
  }[] = [];
  sandboxOf: { sourceId: string; sourceName: string } | null = null;
  /** Set: every command answers WORKSPACE_SUSPENDED with this message (ADR 0031). */
  suspended: string | null = null;
  /** Support access requests and what staff did (ADR 0031). */
  supportRequests: {
    id: string;
    staffName: string;
    reason: string;
    hours: number;
    status: string;
    requestedAt: string;
    expiresAt?: string;
  }[] = [];
  supportActivity: { at: string; staffName: string; action: string; reason: string }[] = [];
  sandboxPreview: unknown = { ops: [], conflicts: [], report: null };
  /** Notices from EpochWeave (ADR 0034). */
  announcements: { id: string; title: string; body: string; tone: 'info' | 'attention'; startsAt: string; endsAt: string | null }[] = [];
  /** Set when an owner asked to delete the workspace (ADR 0034). */
  deletion: { requestedAt: string; dueAt: string; requestedBy: string } | null = null;
  /** Connectors on offer (connectors.catalog) and the workspace's connections (connections.list). */
  connectorCatalog: Record<string, unknown>[] = [];
  connections: Record<string, unknown>[] = [];
  /** Whether EpochWeave lets this workspace write its own connectors (connectors.custom). */
  customConnectors = true;
  /** Sample data the workspace defines and holds (sampleData.status), and what removing would do. */
  sampleData: Record<string, unknown> = { defined: [], loaded: [], running: null, error: null };
  samplePreview: Record<string, unknown> = { records: 0, changed: 0, used: [], usedTotal: 0, kept: 0 };
  /** What files.links says of each file, and why files.finish refuses, if it does. */
  fileLinks: Record<string, FileLinks> = {};
  uploadRefusal: string | undefined;
  /** What calculations.try answers, by formula, and how far the existing records are. */
  calculations: Record<string, unknown> = {};
  recalculating: Record<string, unknown>[] = [];
  /** What documents.page says a layout prints. */
  documentPage: Record<string, unknown> = {
    heading: 'Quote',
    number: 'Q-1',
    business: { name: 'Acme', lines: [] },
    details: [],
    tables: [],
    totals: [],
    notes: [],
    signatures: [],
  };
  /** Why documents.render and documents.preview refuse, if they do. */
  documentRefusal: string | undefined;
  /** Workflow runs with their journal (workflows.runs, workflows.run). */
  runs: Record<string, unknown>[] = [];
  /** How each workflow is doing (workflows.activity). */
  activity: Record<string, unknown>[] = [];
  /** Workflow drafts saved by the editor, keyed by workflow id. */
  workflowDrafts: Record<string, { props: Record<string, unknown>; savedAt: string }> = {};
  /** What the workspace's connections can do (connections.actions). */
  abilities: Record<string, unknown>[] = [];
  /** Older published connector versions (connectors.get with a version), keyed key@version. */
  olderConnectors: Record<string, unknown> = {};
  /** What connectors.import reads from any description. */
  imported: Record<string, unknown> = { definition: {}, operations: [], warnings: [] };

  /** Files are saved by id; the record then says what each is, as the server does. */
  private withFiles(values: Record<string, unknown>): Record<string, unknown> {
    const file = (x: unknown): unknown => (x !== null && typeof x === 'object' && 'id' in x ? arrived(String(x.id)) : x);
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Array.isArray(v) ? v.map(file) : v]));
  }

  private handle(name: string, i: Record<string, unknown>): unknown {
    const now = '2026-12-23T10:00:00.000Z';
    const actor = { type: 'user', id: 'u1' };
    switch (name) {
      case 'support.requests':
        return { requests: this.supportRequests };
      case 'workspace.deletion':
        return { deletion: this.deletion };
      case 'workspace.requestDeletion':
        this.deletion = { requestedAt: now, dueAt: '2027-01-22T10:00:00.000Z', requestedBy: 'Amina Otieno' };
        return { deletion: this.deletion };
      case 'workspace.cancelDeletion':
        this.deletion = null;
        return { deletion: null };
      case 'support.activity':
        return { activity: this.supportActivity };
      case 'support.decide': {
        const r = this.supportRequests.find((x) => x.id === i['request']);
        if (r)
          Object.assign(r, i['approve'] === true ? { status: 'approved', expiresAt: '2026-12-24T10:00:00.000Z' } : { status: 'declined' });
        return { request: r };
      }
      case 'support.end': {
        const r = this.supportRequests.find((x) => x.id === i['request']);
        if (r) r.status = 'ended';
        return { request: r };
      }
      case 'sampleData.status':
        return this.sampleData;
      case 'sampleData.preview':
        return this.samplePreview;
      case 'sampleData.load':
      case 'sampleData.reset':
      case 'sampleData.remove':
        this.sampleData = { ...this.sampleData, running: name.split('.')[1] };
        return this.sampleData;
      case 'sandboxes.current':
        return { sandbox: this.sandboxOf };
      case 'sandboxes.list':
        return { sandboxes: this.sandboxes };
      case 'sandboxes.create': {
        const s = {
          id: 'sbx-1',
          name: String(i['name']),
          createdAt: now,
          createdBy: { id: 'u1', name: 'Amina Otieno' },
          copiedRecords: i['copyRecords'] === true,
          promotedAt: null,
        };
        this.sandboxes.push(s);
        return { id: s.id, name: s.name };
      }
      case 'sandboxes.preview':
        return this.sandboxPreview;
      case 'sandboxes.promote':
        return { version: 8, ops: 1 };
      case 'sandboxes.delete':
        this.sandboxes = this.sandboxes.filter((s) => s.id !== i['sandbox']);
        return { deleted: i['sandbox'] };
      case 'metadata.resolved':
        return this.metadata;
      case 'workspace.myAccess':
        return { capabilities: this.capabilities, canCreate: this.canCreate, closed: this.closed };
      case 'workspace.settings':
        return this.settings;
      case 'workspace.update': {
        const merge = (k: string) => ({ ...(this.settings[k] as object), ...((i[k] as object | undefined) ?? {}) });
        this.settings = {
          ...this.settings,
          ...(typeof i['name'] === 'string' ? { name: i['name'] } : {}),
          business: merge('business'),
          locale: merge('locale'),
          branding: merge('branding'),
        };
        return this.settings;
      }
      case 'workspace.logo':
        return { logo: null };
      case 'me.preferences':
        return this.prefs;
      case 'me.setPreferences': {
        const next: Record<string, unknown> = { ...this.prefs };
        for (const [k, v] of Object.entries(i)) {
          if (v === null) Reflect.deleteProperty(next, k);
          else next[k] = v;
        }
        this.prefs = next;
        return this.prefs;
      }
      case 'setup.status':
        return this.setup;
      case 'setup.confirm':
        this.setup = { ...this.setup, confirmed: [...new Set([...this.setup.confirmed, String(i['step'])])] };
        return { confirmed: i['step'] };
      case 'setup.dismiss':
        this.setup = { ...this.setup, dismissed: i['hidden'] !== false, show: i['hidden'] === false };
        return { hidden: i['hidden'] !== false };
      case 'workflows.tasks': {
        const filter = typeof i['filter'] === 'string' ? i['filter'] : 'open';
        return this.tasks.filter((t) => {
          const open = t['status'] === 'open';
          if (filter === 'decided') return !open;
          if (filter === 'asked') return open && (t['askedBy'] as { id?: string } | null)?.id === 'u1';
          if (!open || t['canAnswer'] !== true) return false;
          if (filter === 'waiting') return t['kind'] === 'approval';
          if (filter === 'forms') return t['kind'] === 'form';
          return true;
        });
      }
      case 'workflows.tasksFor':
        return this.tasks.filter((t) => t['status'] === 'open' && (t['about'] as { id?: string } | undefined)?.id === i['id']);
      case 'workflows.answer': {
        this.tasks = this.tasks.map((t) =>
          t['id'] === i['taskId']
            ? {
                ...t,
                status: 'done',
                canAnswer: false,
                result: { decision: i['decision'], comment: i['comment'] },
                decidedBy: { id: 'u1', name: 'Amina Otieno' },
                decidedAt: now,
              }
            : t,
        );
        return { ok: true };
      }
      case 'notifications.list':
        return { items: this.notices, unread: this.notices.filter((n) => !n.read).length };
      case 'notifications.read': {
        const ids = i['ids'] as string[] | undefined;
        this.notices = this.notices.map((n) => (ids === undefined || ids.includes(n.id) ? { ...n, read: true } : n));
        return { read: true };
      }
      case 'dashboards.list':
        return Object.values(this.dashboards).map((d) => ({
          id: d.id,
          name: d.props['name'],
          shared: d.shared,
          blocks: (d.props['elements'] as unknown[]).length,
        }));
      case 'dashboards.get': {
        const d = this.dashboards[String(i['id'])];
        return d ?? json(404, { code: 'NOT_FOUND', message: 'No dashboard' });
      }
      case 'dashboards.pin': {
        const to = i['to'] as { id?: string; name?: string; shared?: boolean };
        const id = to.id ?? (to.shared === true ? 'report:dashboard.new' : 'mine:0190f5a2-0000-7000-8000-0000000000d9');
        const report = this.metadata.components.find((c) => c.id === i['report']);
        const block = ((report?.props['elements'] as Record<string, unknown>[] | undefined) ?? []).find((b) => b['id'] === i['block']);
        const was = this.dashboards[id];
        const elements = [
          ...((was?.props['elements'] as unknown[] | undefined) ?? []),
          { ...block, id: 'pin1', source: { report: i['report'], block: i['block'] } },
        ];
        this.dashboards[id] = {
          id,
          shared: id.startsWith('report:'),
          version: (was?.version ?? 0) + 1,
          props: {
            name: was?.props['name'] ?? to.name,
            kind: 'dashboard',
            period: 'range',
            datasets: report?.props['datasets'] ?? {},
            elements,
          },
        };
        return { id, version: this.dashboards[id].version };
      }
      case 'dashboards.save': {
        const d = this.dashboards[String(i['id'])];
        if (!d) return json(404, { code: 'NOT_FOUND', message: 'No dashboard' });
        this.dashboards[d.id] = { ...d, props: i['props'] as Record<string, unknown>, version: d.version + 1 };
        return { id: d.id, version: d.version + 1 };
      }
      case 'dashboards.remove':
        Reflect.deleteProperty(this.dashboards, String(i['id']));
        return { removed: true };
      case 'assistant.ask': {
        const at = now;
        const question = { role: 'user', text: i['message'], at };
        const answer = { role: 'assistant', at, text: 'I could not find that.', ...this.assistantAnswers.shift() };
        let t = this.threads.find((x) => x.id === i['thread']);
        if (!t) {
          t = {
            id: `0190f5a2-0000-7000-8000-00000000000${String(this.threads.length + 1)}`,
            title: String(i['message']),
            updatedAt: at,
            messages: [],
          };
          this.threads.unshift(t);
        }
        t.messages.push(question, answer);
        return { thread: t.id, title: t.title, question, answer };
      }
      case 'assistant.confirm': {
        const t = this.threads.find((x) => x.id === i['thread']);
        const m = t?.messages.find((x) => (x['action'] as { id?: string } | undefined)?.id === i['action']);
        if (!t || !m) return json(404, { code: 'NOT_FOUND', message: 'No such proposed change' });
        const confirmed = i['decision'] === 'confirm';
        m['action'] = { ...(m['action'] as object), status: confirmed ? 'done' : 'cancelled' };
        t.messages.push({ role: 'assistant', at: now, text: confirmed ? 'Done: delete a record.' : 'Cancelled. Nothing was changed.' });
        return { thread: t.id, messages: t.messages };
      }
      case 'assistant.threads':
        return this.threads.map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, messages: t.messages.length }));
      case 'assistant.thread': {
        const t = this.threads.find((x) => x.id === i['id']);
        return t ?? json(404, { code: 'NOT_FOUND', message: 'No such conversation' });
      }
      case 'assistant.forget':
        this.threads = this.threads.filter((x) => x.id !== i['id']);
        return { removed: true };
      case 'composer.suggestModules':
        return { modules: this.moduleSuggestions };
      case 'modules.contents':
        return {
          key: i['key'],
          name: 'CRM',
          version: '1.0.0',
          description: 'Deals and stages.',
          publisher: 'EpochWeave',
          requires: {},
          objects: [
            {
              key: 'crm.deal',
              label: 'Deal',
              plural: 'Deals',
              fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
              states: ['Open', 'Won'],
            },
          ],
          reports: [{ id: 'report:crm.pipeline', name: 'Pipeline' }],
          workflows: [{ id: 'workflow:crm.welcome', name: 'Welcome new deals', trigger: 'recordEvent', enabled: true }],
          screens: [],
        };
      case 'rates.list':
        return { base: 'KES', currencies: ['USD'], day: '2026-12-24', provider: 'frankfurter', rates: this.rates };
      case 'rates.history':
        return this.rates;
      case 'rates.set': {
        this.rates = [
          { from: String(i['from']), to: String(i['to']), day: String(i['day']), rate: String(i['rate']), source: 'workspace' },
        ];
        return this.rates[0];
      }
      case 'settings.list':
        return { version: this.metadata.version, modules: this.moduleSettings };
      case 'settings.set': {
        for (const m of this.moduleSettings)
          for (const st of m.settings) if (m.module === i['module'] && st.id === i['setting']) st.effective = String(i['value']);
        return { version: this.metadata.version };
      }
      case 'calculations.try':
        return (
          this.calculations[(i['calculation'] as { formula: string }).formula] ?? { problems: [{ message: 'The formula is not finished' }] }
        );
      case 'calculations.status':
        return { objects: this.recalculating };
      case 'documents.page':
        return this.documentPage;
      case 'documents.render':
      case 'documents.preview':
        if (this.documentRefusal !== undefined) return json(422, { code: 'VALIDATION_FAILED', message: this.documentRefusal });
        return { name: 'Quote Q-1.pdf', type: 'application/pdf', base64: btoa('%PDF-1.7') };
      case 'files.start':
        return { id: String(i['name']), upload: `https://storage.test/${String(i['name'])}` };
      case 'files.finish': {
        if (this.uploadRefusal !== undefined) return json(422, { code: 'VALIDATION_FAILED', message: this.uploadRefusal });
        return arrived(String(i['id']));
      }
      case 'files.links':
        return { files: this.fileLinks };
      case 'records.list': {
        const all = this.matching(i);
        const limit = typeof i['limit'] === 'number' ? i['limit'] : 100;
        return { records: all.slice(0, limit), ...(all.length > limit ? { next: 'more' } : {}) };
      }
      case 'records.countEach': {
        // Enough of the server's filters for the tests: equals and one-of.
        const of = this.records.filter((r) => r.object === i['object']);
        const queries = i['queries'] as { filter?: { field: string; op: string; value: unknown }[] }[];
        return {
          counts: queries.map(
            (q) =>
              of.filter((r) =>
                (q.filter ?? []).every((f) =>
                  f.op === 'in' ? (f.value as unknown[]).includes(r.values[f.field]) : f.op === 'eq' ? r.values[f.field] === f.value : true,
                ),
              ).length,
          ),
        };
      }
      case 'records.titles': {
        const ids = new Set(i['ids'] as string[]);
        return {
          titles: Object.fromEntries(
            this.records
              .filter((r) => r.object === i['object'] && ids.has(r.id))
              .map((r) => [r.id, typeof r.values['name'] === 'string' ? r.values['name'] : '']),
          ),
        };
      }
      case 'records.count':
        return { total: this.matching(i).length };
      case 'ai.status':
        return { configured: this.aiConfigured };
      case 'composer.interview':
        return {
          summary: 'Leases of flats.',
          questions: [
            { id: 'deposit', question: 'Do you take a deposit?', why: 'Leases may hold a deposit', suggestedAnswer: 'Yes, one month' },
          ],
        };
      case 'composer.draft':
      case 'composer.revise':
        return {
          blueprint: this.blueprint,
          matches: [{ name: 'Lease', suggestion: { action: 'create' }, reason: 'Nothing like it exists yet', candidates: [] }],
        };
      case 'composer.preview':
        return {
          title: 'Add Leases',
          changeSet: {
            ops: [{ entry: { id: 'object:custom.lease', type: 'object' } }, { entry: { id: 'field:custom.lease.unit', type: 'field' } }],
          },
          problems: [],
          matches: [],
          decisions: { Lease: { action: 'create' } },
          report: { ok: true, issues: [] },
          results: [
            {
              name: 'A lease can be created with its required fields',
              origin: 'generated',
              ok: true,
              steps: [{ index: 0, ok: true, message: 'Create record (custom.lease)' }],
            },
            { name: 'A lease is signed', origin: 'blueprint', ok: true, steps: [{ index: 0, ok: true, message: 'sign on lease' }] },
          ],
          passed: true,
          notices: [],
          metadataVersion: this.metadata.version,
        };
      case 'composer.apply':
        return { version: this.metadata.version + 1, title: 'Add Leases' };
      case 'views.list':
        return {
          notices: [],
          metadataVersion: this.metadata.version,
          canManage: this.capabilities.includes('manageViews'),
          workspace: [],
          personal: this.personalViews,
        };
      case 'views.save': {
        const v = { id: (i['id'] as string | undefined) ?? '0190f5a2-0000-7000-8000-0000000000f1', version: 1, props: i['props'] };
        this.personalViews = [...this.personalViews.filter((x) => x.id !== v.id), v];
        return v;
      }
      case 'records.access':
        return this.recordRights;
      case 'records.delete': {
        const at = this.records.findIndex((r) => r.id === i['id']);
        const r = this.records[at];
        if (!r) return json(404, { code: 'NOT_FOUND', message: 'No such record' });
        this.records.splice(at, 1);
        this.deleted.push({ record: { ...r, version: r.version + 1 }, deletedAt: now });
        return {};
      }
      case 'records.deleted':
        return { records: this.deleted.filter((d) => d.record.object === i['object']).reverse() };
      case 'records.restore': {
        const at = this.deleted.findIndex((d) => d.record.id === i['id']);
        const d = this.deleted[at];
        if (!d) return json(404, { code: 'NOT_FOUND', message: 'No such deleted record' });
        if (d.record.version !== i['version']) return json(409, { code: 'CONFLICT', message: 'Someone changed this record' });
        this.deleted.splice(at, 1);
        const back = { ...d.record, version: d.record.version + 1 };
        this.records.push(back);
        return back;
      }
      case 'records.get':
        return this.records.find((r) => r.id === i['id']) ?? json(404, { code: 'NOT_FOUND', message: 'No such record' });
      case 'records.create': {
        const r: RecordJson = {
          id: typeof i['id'] === 'string' ? i['id'] : `new-${String(this.records.length + 1)}`,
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
      case 'records.update': {
        const r = this.records.find((x) => x.id === i['id']);
        if (!r) return json(404, { code: 'NOT_FOUND', message: 'No such record' });
        if (r.version !== i['version']) return json(409, { code: 'VERSION_CONFLICT', message: 'Someone changed it first' });
        const next = { ...r, version: r.version + 1, values: { ...r.values, ...this.withFiles(i['values'] as Record<string, unknown>) } };
        this.records = this.records.map((x) => (x.id === r.id ? next : x));
        return next;
      }
      case 'records.history':
      case 'members.list':
      case 'metadata.history':
        return [];
      case 'workflows.runs':
        return this.runs
          .filter((r) => i['status'] === undefined || r['status'] === i['status'])
          .map(({ steps: _s, definition: d, ...r }) => ({ ...r, ...pickName(d) }));
      case 'workflows.activity':
        return this.activity;
      case 'workflows.start':
        return { runId: String(this.runs[0]?.['id']) };
      case 'workflows.run': {
        const found = this.runs.find((r) => r['id'] === i['runId']);
        if (!found) return json(404, { code: 'NOT_FOUND', message: 'No run' });
        return found;
      }
      case 'roles.list':
        return this.roles;
      case 'workflows.try':
        return this.tried;
      case 'connections.list':
        return this.connections;
      case 'connections.actions':
        return this.abilities;
      case 'connections.define':
        return { ...(i['connection'] as Record<string, unknown>), secretsSet: [], version: 1 };
      case 'connections.startSignIn':
        return { url: 'https://service.test/authorize?state=x' };
      case 'connectors.catalog':
        return this.connectorCatalog;
      case 'workflows.drafts':
        return Object.entries(this.workflowDrafts).map(([workflow, d]) => ({
          workflow,
          name: typeof d.props['name'] === 'string' ? d.props['name'] : workflow,
          savedAt: d.savedAt,
        }));
      case 'workflows.draft':
        return this.workflowDrafts[String(i['workflow'])] ?? null;
      case 'workflows.saveDraft':
        this.workflowDrafts[String(i['workflow'])] = { props: i['props'] as Record<string, unknown>, savedAt: now };
        return { savedAt: now };
      case 'workflows.discardDraft':
        this.workflowDrafts = Object.fromEntries(Object.entries(this.workflowDrafts).filter(([k]) => k !== i['workflow']));
        return { discarded: true };
      case 'connectors.custom':
        return { allowed: this.customConnectors };
      case 'connectors.get': {
        const found = this.connectorCatalog.find((x) => (x['definition'] as { key: string }).key === i['key']);
        const old = typeof i['version'] === 'string' ? this.olderConnectors[`${String(i['key'])}@${i['version']}`] : undefined;
        return old !== undefined ? { ...found, definition: old } : found;
      }
      case 'connectors.check':
        return { issues: [] };
      case 'connectors.import': {
        const select = i['select'] as string[] | undefined;
        if (!select) return this.imported;
        const d = this.imported['definition'] as { actions?: { key: string }[] };
        return { ...this.imported, definition: { ...d, actions: (d.actions ?? []).filter((a) => select.includes(a.key)) } };
      }
      case 'connectors.save':
        return { source: 'workspace', definition: i['definition'], version: 1, platformApp: false };
      case 'metadata.apply': {
        // Module operations change the installed list, as the pipeline would.
        const ops = (i['changeSet'] as { ops?: { op: string; module?: string; version?: string }[] } | undefined)?.ops ?? [];
        let modules = [...this.metadata.modules];
        for (const o of ops) {
          if (o.op === 'installModule' || o.op === 'upgradeModule')
            modules = [...modules.filter((m) => m.key !== o.module), { key: String(o.module), version: String(o.version) }];
          if (o.op === 'uninstallModule') modules = modules.filter((m) => m.key !== o.module);
        }
        this.metadata = { ...this.metadata, version: this.metadata.version + 1, modules };
        return { version: this.metadata.version, report: { ok: true, issues: [] } };
      }
      case 'records.import': {
        const rows = (i['rows'] as Record<string, unknown>[] | undefined) ?? [];
        const bad = rows.findIndex((r) => r['name'] === '');
        if (bad >= 0) return { ok: false, rows: rows.length, errors: [{ row: bad + 1, message: 'Name is needed' }] };
        if (i['check'] === true) return { ok: true, rows: rows.length, errors: [] };
        return { ok: true, rows: rows.length, created: rows.length, errors: [] };
      }
      case 'reports.run':
      case 'dashboards.run':
      case 'reports.preview': {
        const props = i['props'] as { elements?: unknown[] } | undefined;
        return {
          report: i['report'] ?? 'report:draft',
          name: 'Profit and loss',
          period: 'range',
          current: { from: i['from'], to: i['to'] },
          ...(i['compare'] !== 'none' ? { previous: { from: '2026-10-31', to: '2026-11-30' } } : {}),
          compare: i['compare'] ?? 'none',
          blocks: props?.elements ?? [
            { id: 'net', kind: 'kpi', dataset: 'monthly', measures: ['net'], options: { trend: true } },
            { id: 'trend', kind: 'bar', dataset: 'monthly', measures: ['net'], title: 'Net profit by month' },
            { id: 'pl', kind: 'statement', dataset: 'pl' },
          ],
          datasets: {
            monthly: {
              kind: 'groups',
              dimensions: [{ id: 'month', label: 'Month', bucket: 'month' }],
              measures: [{ id: 'net', label: 'Net profit', format: 'money', currency: 'KES' }],
              rows: [
                { keys: ['2026-11-01'], labels: ['Nov 2026'], values: { net: '-1200' } },
                { keys: ['2026-12-01'], labels: ['Dec 2026'], values: { net: '-38465' } },
              ],
              total: { values: { net: '-39665' } },
            },
            pl: {
              kind: 'statement',
              currency: 'KES',
              columns: [
                { id: 'current', label: 'This period' },
                ...(i['compare'] !== 'none' ? [{ id: 'previous', label: 'Previous period' }] : []),
              ],
              rows: [
                {
                  id: 'revenue',
                  kind: 'section',
                  label: 'Revenue',
                  cells: { current: '12935', previous: null },
                  lines: [
                    {
                      key: 'a1',
                      label: '4000 Sales',
                      cells: { current: '12935', previous: null },
                      record: { object: 'crm.deal', id: 'a1' },
                    },
                  ],
                },
                { id: 'net', kind: 'total', label: 'Net profit', cells: { current: '-38465', previous: null }, lines: [] },
              ],
            },
          },
        };
      }
      case 'reports.save': {
        this.metadata = { ...this.metadata, version: this.metadata.version + 1 };
        return { version: this.metadata.version };
      }
      case 'modules.available':
        return {
          modules: [
            ...this.marketplace,
            {
              key: 'accounting',
              name: 'Accounting',
              description: 'Double-entry bookkeeping.',
              summary: 'Books, invoices, bills and bank',
              icon: 'ledger',
              accent: '#0f766e',
              tier: 'official',
              publisher: 'EpochWeave',
              label: 'official',
              categories: ['finance'],
              withdrawn: {},
              latest: '0.2.0',
              versions: ['0.2.0', '0.1.0'],
              requires: {},
            },
            {
              key: 'crm',
              name: 'CRM',
              description: 'Deals and stages.',
              tier: 'official',
              publisher: 'EpochWeave',
              label: 'official',
              categories: ['sales'],
              withdrawn: {},
              latest: '1.0.0',
              versions: ['1.0.0'],
              requires: {},
            },
          ],
        };
      default:
        return json(400, { code: 'UNKNOWN_COMMAND', message: name });
    }
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const pickName = (d: unknown): object => {
  const name = (d as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' ? { name } : {};
};
