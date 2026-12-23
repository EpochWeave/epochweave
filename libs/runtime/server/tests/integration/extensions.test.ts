/**
 * Extension points end to end: a partner module's Wasm plugin prepares and validates records and
 * runs as a workflow step that evaluates a workspace model through a host function; workflow code
 * steps run sandboxed JavaScript. Real Postgres, OpenFGA and logic engine.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
const logs: string[] = [];

const ctx = (): CommandContext => {
  const actor: Actor = { type: 'user', id: owner };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (command: string, input: unknown): Promise<unknown> => p.bus.execute(ctx(), command, input);
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: unknown }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: unknown };
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-ext-test-${randomBytes(6).toString('hex')}`,
    },
    extensionLog: (e) => logs.push(`${e.module}.${e.extension} ${e.level}: ${e.message}`),
  });
  const s = await p.identity.signUp({ email: 'owner@ext.test', password: PASS, displayName: 'Owner', workspaceName: 'Ext' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  const applied = run('metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Install the extension module',
      source: 'user',
      ops: [
        { op: 'installModule', module: 'fixture-wasm', version: '1.0.0' },
        def('model:custom.double', 'model', {
          name: 'Double',
          elements: [
            { id: 'n', kind: 'input', name: 'n', type: 'number' },
            { id: 'd', kind: 'value', name: 'doubled', formula: 'n * 2' },
          ],
        }),
        def('workflow:custom.noteWork', 'workflow', {
          name: 'Work on a note',
          trigger: { type: 'manual', object: 'fixturewasm.note' },
          steps: [
            {
              id: 'sum',
              type: 'code',
              language: 'javascript',
              source: 'return { total: input.a + input.b, label: "t:" + input.title };',
              input: { a: 2, b: 3, title: { $formula: 'record.title' } },
              outputs: { total: 'number', label: 'text' },
            },
            {
              id: 'calc',
              type: 'extension',
              extension: 'fixture-wasm.calculate',
              input: { model: 'model:custom.double', input: { n: { $formula: 'sum.total' } } },
            },
            {
              id: 'rename',
              type: 'recordUpdate',
              object: 'fixturewasm.note',
              record: { $formula: 'record.id' },
              values: { title: { $formula: 'sum.label' } },
            },
          ],
        }),
        def('workflow:custom.forever', 'workflow', {
          name: 'Never ends',
          trigger: { type: 'manual' },
          steps: [{ id: 'spin', type: 'code', language: 'javascript', source: 'while (true) {}', timeoutMs: 200 }],
        }),
      ],
    },
  });
  await applied.catch((e: unknown) => {
    // Show the change pipeline's report when the setup itself is wrong.
    throw new Error(JSON.stringify((e as { details?: unknown }).details).slice(0, 3000));
  });
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('extensions', () => {
  it('a plugin prepares values before a record is saved', async () => {
    const note = (await run('records.create', { object: 'fixturewasm.note', values: { title: 'Hello' } })) as { values: { code: string } };
    expect(note.values.code).toBe('FW-1');
  });

  it('a plugin rejects saves with its own reasons, on create and on update', async () => {
    const bad = await failure(run('records.create', { object: 'fixturewasm.note', values: { title: 'Please REJECT me' } }));
    expect(bad).toMatchObject({ code: 'VALIDATION_FAILED', message: 'A title may not say REJECT' });
    expect(bad.details).toEqual({
      failures: [{ extension: 'fixture-wasm.screen', field: 'title', message: 'A title may not say REJECT' }],
    });
    const ok = (await run('records.create', { object: 'fixturewasm.note', values: { title: 'Fine' } })) as { id: string };
    expect(
      (await failure(run('records.update', { object: 'fixturewasm.note', id: ok.id, version: 1, values: { title: 'REJECT' } }))).code,
    ).toBe('VALIDATION_FAILED');
  });

  it('workflows run sandboxed code and module steps that use host functions', async () => {
    const note = (await run('records.create', { object: 'fixturewasm.note', values: { title: 'Hello' } })) as { id: string };
    const { runId } = (await run('workflows.start', { workflow: 'workflow:custom.noteWork', recordId: note.id })) as { runId: string };
    await p.workflows.tick();
    const r = (await run('workflows.run', { runId })) as { status: string; error?: unknown; steps: { path: string; output: unknown }[] };
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('completed');
    const out = Object.fromEntries(r.steps.map((s) => [s.path, s.output]));
    expect(out['sum']).toEqual({ total: '5', label: 't:Hello' });
    expect(out['calc']).toEqual({ ok: { doubled: '10' } });
    const after = (await run('records.get', { object: 'fixturewasm.note', id: note.id })) as { values: { title: string } };
    expect(after.values.title).toBe('t:Hello');
  });

  it('runaway code fails the run instead of hanging the worker', async () => {
    const { runId } = (await run('workflows.start', { workflow: 'workflow:custom.forever' })) as { runId: string };
    const started = Date.now();
    await p.workflows.tick();
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await run('workflows.run', { runId })).toMatchObject({ status: 'failed', error: { step: 'spin', code: 'EXTENSION_FAILED' } });
  });
});
