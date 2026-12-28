import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { capMemory, inspectWasm, PluginHost, pluginProblems, type CallScope, type HostServices, type PluginSource } from '../../src';
import { COPY_INPUT, KERNEL, wat } from '../wat';

const plugin = wat(`(module ${KERNEL}
  (import "extism:host/user" "ew_model" (func $model (param i64) (result i64)))
  (import "extism:host/user" "ew_records" (func $records (param i64) (result i64)))
  (import "extism:host/user" "ew_log" (func $log (param i64)))
  (memory (export "memory") 1)
  (global $count (mut i32) (i32.const 0))
  ${COPY_INPUT}
  (func (export "echo") (result i32) (call $output (call $copy_input)) (i32.const 0))
  (func (export "model") (result i32) (call $output (call $model (call $copy_input))) (i32.const 0))
  (func (export "records") (result i32) (call $output (call $records (call $copy_input))) (i32.const 0))
  (func (export "log") (result i32) (call $log (call $copy_input)) (call $output (call $copy_input)) (i32.const 0))
  (func (export "count") (result i32) (local $o i64)
    (global.set $count (i32.add (global.get $count) (i32.const 1)))
    (local.set $o (call $alloc (i64.const 1)))
    (call $store_u8 (local.get $o) (i32.add (i32.const 48) (global.get $count)))
    (call $output (local.get $o)) (i32.const 0))
  (func (export "spin") (result i32) (loop $l (br $l)) (i32.const 0))
  (func (export "grow") (result i32) (drop (memory.grow (i32.const 2000))) (i32.store (i32.const 70000000) (i32.const 1)) (i32.const 0))
)`);

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const source = (cacheKey: string, bytes = plugin, extra: Partial<PluginSource> = {}): PluginSource => ({
  cacheKey,
  sha256: sha(bytes),
  memoryMb: 2,
  timeoutMs: 400,
  bytes: () => Promise.resolve(bytes),
  ...extra,
});
const logs: string[] = [];
const services: HostServices = {
  log: (s, level, message) => logs.push(`${s.tenantId} ${level} ${message}`),
  evaluateModel: (s, r) => Promise.resolve({ tenant: s.tenantId, model: r.model, input: r.input }),
  readRecords: (s, r) => Promise.resolve({ records: [{ object: r.object, tenant: s.tenantId }] }),
  http: () => Promise.resolve({ status: 200 }),
};
const scope = (tenantId: string): CallScope => ({
  tenantId,
  actor: { type: 'user', id: 'u' },
  module: 'fixture',
  extension: 'x',
  reads: ['t.allowed'],
});
const host = new PluginHost(services);
afterAll(() => host.close());

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code ?? 'ERR'}: ${(e as Error).message}`;
  }
}

describe('plugin host', () => {
  it('passes JSON in and out', async () => {
    expect(await host.call(source('A'), 'echo', { hello: 'world' }, scope('A'))).toEqual({ hello: 'world' });
  });

  it('host functions run in the context of the call, such as the transaction it is part of', async () => {
    const context = new AsyncLocalStorage<string>();
    const aware = new PluginHost({ ...services, readRecords: () => Promise.resolve(context.getStore() ?? 'none') });
    const read = (name: string) => context.run(name, () => aware.call(source('A'), 'records', { object: 't.allowed' }, scope('A')));
    expect(await Promise.all([read('first'), read('second')])).toEqual([{ ok: 'first' }, { ok: 'second' }]);
    await aware.close();
  });

  it('host functions act in the scope of each call and refuse undeclared reads', async () => {
    expect(await host.call(source('A'), 'model', { model: 'model:t.m', input: { x: '1' } }, scope('A'))).toEqual({
      ok: { tenant: 'A', model: 'model:t.m', input: { x: '1' } },
    });
    expect(await host.call(source('A'), 'records', { object: 't.allowed' }, scope('A'))).toEqual({
      ok: { records: [{ object: 't.allowed', tenant: 'A' }] },
    });
    expect(await host.call(source('A'), 'records', { object: 't.secret' }, scope('A'))).toEqual({
      error: 'this extension may not read "t.secret"',
    });
    await host.call(source('A'), 'log', { level: 'warn', message: 'careful' }, scope('A'));
    expect(logs).toContain('A warn careful');
  });

  it('keeps no state across workspaces', async () => {
    expect(await host.call(source('T1'), 'count', null, scope('T1'))).toBe(1);
    expect(await host.call(source('T1'), 'count', null, scope('T1'))).toBe(2);
    expect(await host.call(source('T2'), 'count', null, scope('T2'))).toBe(1);
  });

  it('stops a runaway call at its deadline and keeps working', async () => {
    const t = Date.now();
    expect(await code(host.call(source('S'), 'spin', null, scope('S')))).toMatch(/^EXTENSION_FAILED: fixture.x ran longer than 400 ms/);
    expect(Date.now() - t).toBeLessThan(3000);
    expect(await host.call(source('S'), 'echo', 'still here', scope('S'))).toBe('still here');
  });

  it('caps memory in the module itself', async () => {
    expect(await code(host.call(source('M'), 'grow', null, scope('M')))).toMatch(/^EXTENSION_FAILED/);
    const capped = inspectWasm(capMemory(plugin, 32));
    expect(capped.memories).toEqual([{ imported: false, minPages: 1, maxPages: 32, shared: false, memory64: false }]);
  });

  it('refuses tampered files, unknown functions and modules that ask for too much', async () => {
    expect(await code(host.call(source('X', plugin, { sha256: '0'.repeat(64) }), 'echo', null, scope('X')))).toMatch(/checksum/);
    expect(await code(host.call(source('A'), 'nope', null, scope('A')))).toMatch(/has no function "nope"/);
    const greedy = wat(
      `(module (import "wasi_snapshot_preview1" "fd_write" (func (param i32 i32 i32 i32) (result i32))) (import "extism:host/user" "ew_shell" (func (param i64))) (memory 1 1 shared))`,
    );
    expect(pluginProblems(inspectWasm(greedy), { maxPages: 16, hostFunctions: ['ew_log'] })).toEqual([
      'imports wasi_snapshot_preview1.fd_write, which plugins may not use',
      'imports host function "ew_shell", which does not exist',
      'uses shared memory',
    ]);
    const big = wat('(module (memory 100))');
    expect(await code(host.call(source('B', big), 'x', null, scope('B')))).toMatch(/needs 100 pages of memory at start; the limit is 32/);
  });
});
