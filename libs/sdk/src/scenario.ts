import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CommandContext } from '@ew/platform/commands';
import { S3Store } from '@ew/platform/files';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';

/**
 * Scenario tests for a module: the whole platform on a real database, with the module installed
 * through the change pipeline the way a workspace installs it, people in roles, records, flows and
 * workflows. Needs Postgres and OpenFGA (the local stack, or the CI services), and S3 storage for
 * files and pictured sample data: `EW_TEST_ADMIN_URL`, `EW_TEST_OPENFGA_URL` and `EW_TEST_S3_URL`.
 */

/** Roles people can have in a scenario besides its owner. */
export type ScenarioRole = 'admin' | 'member' | 'viewer' | (string & {});

export interface ScenarioOptions {
  /** Module keys to install, newest version each ("accounting"), or "key@version". */
  readonly install: readonly string[];
  /** Registry directory; defaults to <repo>/modules. */
  readonly registry?: string;
  /** The workspace's company currency, e.g. "KES". */
  readonly baseCurrency?: string;
  /** The scenario's clock (fixed; advance it with `clock.advance`). Default 2026-12-24T08:00:00Z. */
  readonly now?: string;
  /** More people by name, each with a role in the workspace: { member: 'member', viewer: 'viewer' }. */
  readonly people?: Readonly<Record<string, ScenarioRole>>;
}

/** A record as commands return it. */
export interface ScenarioRecord {
  readonly id: string;
  readonly version: number;
  readonly values: Record<string, unknown>;
  readonly labels?: Record<string, string>;
}

/** Why something was refused, or an empty object when it was not. */
export interface Refusal {
  readonly code?: string;
  readonly message?: string;
  readonly details?: unknown;
}

export interface Scenario {
  readonly tenantId: string;
  readonly clock: FixedClock;
  /** User ids by name; "owner" is always there. */
  readonly people: Readonly<Record<string, string>>;
  /** The platform itself, for what the helpers below do not cover. */
  readonly platform: Platform;
  /** Run a command as someone (default: the owner). */
  run<T = unknown>(command: string, input?: unknown, as?: string): Promise<T>;
  create(object: string, values: Record<string, unknown>, as?: string): Promise<ScenarioRecord>;
  get(object: string, id: string, as?: string): Promise<ScenarioRecord>;
  list(object: string, filter?: unknown[], as?: string): Promise<ScenarioRecord[]>;
  update(object: string, id: string, values: Record<string, unknown>, as?: string): Promise<ScenarioRecord>;
  /** Move a record through its flow (it is read first, so its version is current). */
  transition(object: string, id: string, event: string, as?: string): Promise<ScenarioRecord>;
  /** Start a manual workflow and run it to the end (or its first wait). */
  workflow(id: string, recordId?: string, as?: string): Promise<{ status: string; error?: unknown }>;
  /** Load the sample data of the modules, as Settings and the worker do; throws what went wrong. */
  loadSample(): Promise<void>;
  /** What a refused call said, for assertions: `expect((await s.refusal(p)).message).toContain(...)`. */
  refusal(call: Promise<unknown>): Promise<Refusal>;
  close(): Promise<void>;
}

const PASS = 'a long and memorable passphrase';

function repoRoot(from: string): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'nx.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No workspace root (nx.json) above ${from}`);
    dir = parent;
  }
}

/** A workspace with the modules installed, ready for a scenario. Close it in `afterAll`. */
export async function createScenario(options: ScenarioOptions): Promise<Scenario> {
  const clock = new FixedClock(new Date(options.now ?? '2026-12-24T08:00:00Z'));
  const db: TestDatabase = await createTestDatabase();
  let platform: Platform | undefined;
  try {
    platform = await createPlatform({
      schema: { ownerUrl: db.urls.ownerUrl },
      systemUrl: db.urls.systemUrl,
      appUrl: db.urls.appUrl,
      registryDir: options.registry ?? join(repoRoot(process.cwd()), 'modules'),
      openFga: {
        apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
        storeName: `ew-scenario-${randomBytes(6).toString('hex')}`,
      },
      files: {
        store: new S3Store({
          endpoint: process.env['EW_TEST_S3_URL'] ?? 'http://localhost:58333',
          bucket: 'ew-test',
          region: 'auto',
          accessKeyId: 'ew_dev',
          secretAccessKey: 'ew_dev_secret',
        }),
      },
      clock,
    });
    const p = platform;
    const signed = await p.identity.signUp({
      email: 'owner@scenario.test',
      password: PASS,
      displayName: 'Owner',
      workspaceName: 'Scenario',
    });
    const tenantId = signed.tenantId;
    const people: Record<string, string> = { owner: signed.session.user.id };
    await p.access.flush();

    const who = (as: string): string => {
      const id = people[as];
      if (id === undefined) throw new Error(`No one called "${as}" in this scenario (people: ${Object.keys(people).join(', ')})`);
      return id;
    };
    const run = <T = unknown>(command: string, input: unknown = {}, as = 'owner'): Promise<T> => {
      const actor: Actor = { type: 'user', id: who(as) };
      const ctx: CommandContext = { tenantId, actor, access: p.access.for(tenantId, actor) };
      return p.bus.execute(ctx, command, input) as Promise<T>;
    };

    if (options.baseCurrency !== undefined) await run('workspace.update', { locale: { baseCurrency: options.baseCurrency } });
    if (options.install.length > 0) {
      const available = (await run<{ modules: { key: string; latest: string }[] }>('modules.available')).modules;
      const ops = options.install.map((asked) => {
        const [key = asked, version] = asked.split('@');
        const found = available.find((m) => m.key === key);
        if (!found) throw new Error(`The registry has no module "${key}"`);
        return { op: 'installModule', module: key, version: version ?? found.latest };
      });
      try {
        await run('metadata.apply', {
          expectedVersion: 0,
          changeSet: { title: `Install ${options.install.join(', ')}`, source: 'user', ops },
        });
      } catch (e) {
        // Say what the checks found, not only that something did.
        const issues = (e as { details?: { report?: { issues?: { severity: string; message: string }[] } } }).details?.report?.issues ?? [];
        const errors = issues.filter((i) => i.severity === 'error').map((i) => i.message);
        throw new Error(errors.length > 0 ? `The install did not pass its checks:\n- ${errors.join('\n- ')}` : String(e), { cause: e });
      }
    }
    for (const [name, role] of Object.entries(options.people ?? {})) {
      const email = `${name}@scenario.test`;
      const inv = await run<{ token: string }>('members.invite', { email, role });
      const u = await p.identity.signUp({ email, password: PASS, displayName: name, workspaceName: `${name}'s own` });
      await p.identity.acceptInvitation(inv.token, u.session.user);
      people[name] = u.session.user.id;
    }
    await p.access.flush();

    const get = (object: string, id: string, as = 'owner') => run<ScenarioRecord>('records.get', { object, id }, as);
    return {
      tenantId,
      clock,
      people,
      platform: p,
      run,
      create: (object, values, as = 'owner') => run<ScenarioRecord>('records.create', { object, values }, as),
      get,
      list: async (object, filter = [], as = 'owner') =>
        (await run<{ records: ScenarioRecord[] }>('records.list', { object, filter, limit: 500 }, as)).records,
      update: async (object, id, values, as = 'owner') => {
        const r = await get(object, id, as);
        return run<ScenarioRecord>('records.update', { object, id, version: r.version, values }, as);
      },
      transition: async (object, id, event, as = 'owner') => {
        const r = await get(object, id, as);
        return run<ScenarioRecord>('records.transition', { object, id, version: r.version, event }, as);
      },
      workflow: async (id, recordId, as = 'owner') => {
        const { runId } = await run<{ runId: string }>(
          'workflows.start',
          { workflow: id, ...(recordId !== undefined ? { recordId } : {}) },
          as,
        );
        await p.workflows.tick();
        return run('workflows.run', { runId }, as);
      },
      loadSample: async () => {
        await run('sampleData.load');
        await p.sampleData.runNext();
        const { error } = await run<{ error: string | null }>('sampleData.status');
        if (error !== null) throw new Error(error);
      },
      refusal: async (call) => {
        try {
          await call;
          return {};
        } catch (e) {
          return e as Refusal;
        }
      },
      close: async () => {
        await p.close();
        await db.drop();
      },
    };
  } catch (e) {
    await platform?.close().catch(() => undefined);
    await db.drop().catch(() => undefined);
    throw e;
  }
}
