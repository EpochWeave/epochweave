/** What the browser tests need to be there: a workspace set up as for a client, and people in it. */
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'a long and memorable passphrase';
export const NS = 'fixtureshowcase';
/** Days from now, as a date field holds it. */
export const day = (from: number): string => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
const KES = (amount: string) => ({ amount, currency: 'KES' });

export interface Person {
  readonly workspace: string;
  readonly email: string;
  readonly token: string;
}
interface RecordJson {
  readonly id: string;
  readonly version: number;
  readonly values: Readonly<Record<string, unknown>>;
}

async function post<T>(request: APIRequestContext, path: string, body: unknown, token?: string): Promise<T> {
  const r = await request.post(path, { data: body, ...(token !== undefined ? { headers: { authorization: `Bearer ${token}` } } : {}) });
  expect(r.ok(), `${path}: ${String(r.status())} ${r.ok() ? '' : await r.text()}`).toBe(true);
  return (await r.json()) as T;
}
export const command = async <T>(request: APIRequestContext, who: Person, name: string, input: unknown = {}): Promise<T> =>
  (await post<{ result: T }>(request, `/v1/workspaces/${who.workspace}/commands/${name}`, input, who.token)).result;
export const create = (request: APIRequestContext, who: Person, object: string, values: Record<string, unknown>): Promise<RecordJson> =>
  command(request, who, 'records.create', { object: `${NS}.${object}`, values });

const define = (id: string, type: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id, type, props },
});

type Apply = (ops: readonly unknown[]) => Promise<unknown>;

/** A new workspace that keeps its books in shillings, and a way to change its setup. */
async function workspace(request: APIRequestContext, workspaceName: string): Promise<{ readonly who: Person; readonly apply: Apply }> {
  const email = `vincent-${randomUUID()}@example.test`;
  const s = await post<{ workspaceId: string; token: string }>(request, '/v1/auth/sign-up', {
    email,
    password: PASSWORD,
    displayName: 'Vincent',
    workspaceName,
  });
  const who = { workspace: s.workspaceId, email, token: s.token };
  await command(request, who, 'workspace.update', { locale: { baseCurrency: 'KES' }, timeZone: 'Africa/Nairobi' });
  return {
    who,
    apply: async (ops) => {
      const { version } = await command<{ version: number }>(request, who, 'metadata.resolved');
      return command(request, who, 'metadata.apply', { expectedVersion: version, changeSet: { title: 'Set up', source: 'user', ops } });
    },
  };
}

/** A workspace of a business that hires out equipment, with a customer, chairs and a tent. */
export async function hireBusiness(request: APIRequestContext): Promise<Person> {
  const { who, apply } = await workspace(request, 'Tamasha Hire');
  await apply([{ op: 'installModule', module: 'equipment-hire', version: '0.1.0' }]);
  const make = (object: string, values: Record<string, unknown>): Promise<RecordJson> =>
    command(request, who, 'records.create', { object: `equipmenthire.${object}`, values });
  await make('customer', { name: 'Wanjiru Kamau', phone: '+254700000101' });
  for (const [name, kind, owned, rate, replacement] of [
    ['Plastic chair, white', 'seating', 200, '15', '1200'],
    ['Cheese tent, 100 seats', 'tents', 2, '6500', '85000'],
  ] as const)
    await make('item', { name, kind, owned, dailyRate: KES(rate), replacementPrice: KES(replacement) });
  return who;
}

/** A workspace of its own with the showcase module, quotes that need approval, and a dashboard. */
export async function owner(request: APIRequestContext): Promise<Person> {
  const { who, apply } = await workspace(request, 'Mwangaza Properties and Event Hire');
  await apply([{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }]);
  await apply([
    define('workflow:custom.quotes', 'workflow', {
      name: 'Approve quotes',
      trigger: { type: 'recordEvent', object: `${NS}.quote`, event: 'created' },
      steps: [{ id: 'ok', type: 'approval', title: 'Approve this quote', assignees: { roles: ['client'] } }],
    }),
    define('report:custom.invoices', 'report', {
      name: 'Money coming in',
      period: 'range',
      compare: 'none',
      datasets: {
        invoices: {
          kind: 'groups',
          object: `${NS}.invoice`,
          date: 'issued',
          dimensions: [{ id: 'customer', field: 'customer' }],
          measures: [
            { id: 'total', label: 'Total', op: 'sum', field: 'total' },
            { id: 'count', label: 'Invoices', op: 'count' },
            { id: 'largest', label: 'Largest invoice', op: 'max', field: 'total' },
          ],
        },
      },
      elements: [
        { id: 'kpi', kind: 'kpi', dataset: 'invoices', measures: ['total', 'count'] },
        { id: 'bars', kind: 'bar', dataset: 'invoices', measures: ['total'] },
        { id: 'table', kind: 'table', dataset: 'invoices', measures: ['total', 'count', 'largest'] },
      ],
    }),
  ]);
  return who;
}

/** A dashboard that everyone in the workspace sees. */
export async function dashboard(request: APIRequestContext, who: Person): Promise<string> {
  const pin = (block: string, to: Record<string, unknown>): Promise<{ id: string }> =>
    command(request, who, 'dashboards.pin', { report: 'report:custom.invoices', block, to });
  const { id } = await pin('kpi', { name: 'Today', shared: true });
  await pin('bars', { id });
  await pin('table', { id });
  return id.replace(/^report:/, '');
}

export async function invite(request: APIRequestContext, by: Person): Promise<{ readonly email: string; readonly token: string }> {
  const email = `amina-${randomUUID()}@example.test`;
  return { email, token: (await command<{ token: string }>(request, by, 'members.invite', { email, role: 'client' })).token };
}

/** Someone from the client's business. */
export async function client(request: APIRequestContext, by: Person): Promise<Person> {
  const { email, token } = await invite(request, by);
  const s = await post<{ token: string }>(request, '/v1/auth/invitations/join', { token, displayName: 'Amina Otieno', password: PASSWORD });
  return { workspace: by.workspace, email, token: s.token };
}

export interface Records {
  readonly customer: RecordJson;
  readonly invoice: RecordJson;
  readonly quote: RecordJson;
  readonly ticket: RecordJson;
}

/** Enough records, with names as long as real ones, for a list to scroll and a table to be wide. */
export async function records(request: APIRequestContext, who: Person): Promise<Records> {
  const customer = await create(request, who, 'person', {
    name: 'Wanjikũ Nyambura Kamau-Ochieng',
    email: 'wanjiku.kamau-ochieng@mwangazaproperties.example',
    phone: '+254 711 222 333',
    since: '2026-01-05',
  });
  const invoice = await create(request, who, 'invoice', {
    number: 'INV-2026-000417',
    customer: customer.id,
    issued: day(0),
    due: day(30),
  });
  const quote = await create(request, who, 'quote', { number: 'Q-2026-0042', customer: customer.id, issued: day(-7) });
  for (const [description, qty, price] of [
    ['Tent, white, 6 by 12 metres, with side panels and lighting', 2, '12500.50'],
    ['Plastic chairs with seat covers', 250, '35'],
  ] as const) {
    await create(request, who, 'invoiceLine', { invoice: invoice.id, description, qty, price: KES(price) });
    await create(request, who, 'quoteLine', { quote: quote.id, description, qty, price: KES(price) });
  }
  const ticket = await create(request, who, 'ticket', {
    subject: 'Generator returned with a broken fuel cap and no cable',
    requester: customer.id,
    priority: 'urgent',
  });
  await create(request, who, 'message', { ticket: ticket.id, body: 'It leaks when it is carried on its side.' });
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      create(request, who, 'invoice', {
        number: `INV-2026-0005${String(i).padStart(2, '0')}`,
        customer: customer.id,
        issued: day(0),
      }),
    ),
  );
  return { customer, invoice, quote, ticket };
}

export async function signIn(page: Page, who: Pick<Person, 'email'>): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
  await page.waitForURL(/\/w\//);
  // The start page may still go on to the first list.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}
