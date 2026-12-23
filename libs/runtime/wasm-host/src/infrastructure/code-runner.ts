import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { DomainError } from '@ew/shared/utils';

export interface CodeLimits {
  /** Wall-clock budget. QuickJS is interrupted at the deadline; a worker past it is terminated. */
  readonly timeoutMs: number;
  readonly memoryMb?: number;
  /** Largest JSON result in bytes. */
  readonly maxOutputBytes?: number;
}

/** Time a worker gets past the deadline to stop on its own before it is terminated. */
const GRACE_MS = 250;

/**
 * Runs in the worker thread: QuickJS with a memory limit and an interrupt at the deadline.
 * Kept as plain CommonJS source so it needs no build step.
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const core = await import(workerData.core);
  const v = await import(workerData.variant);
  const variant = v.default && v.default.default ? v.default.default : v.default || v;
  const quickjs = await core.newQuickJSWASMModuleFromVariant(variant);
  parentPort.on('message', (job) => {
    const runtime = quickjs.newRuntime();
    try {
      runtime.setMemoryLimit(job.memoryMb * 1024 * 1024);
      runtime.setMaxStackSize(1024 * 1024);
      runtime.setInterruptHandler(core.shouldInterruptAfterDeadline(job.deadline));
      const vm = runtime.newContext();
      try {
        const r = vm.evalCode(job.program, 'step.js');
        if (r.error) {
          const err = vm.dump(r.error);
          r.error.dispose();
          const message = typeof err === 'string' ? err : (err && err.name ? err.name : 'Error') + ': ' + (err && err.message ? err.message : '');
          parentPort.postMessage({ id: job.id, error: message });
        } else {
          const text = vm.getString(r.value);
          r.value.dispose();
          parentPort.postMessage({ id: job.id, text });
        }
      } finally {
        vm.dispose();
      }
    } catch (e) {
      parentPort.postMessage({ id: job.id, error: String(e && e.message ? e.message : e) });
    } finally {
      runtime.dispose();
    }
  });
  parentPort.postMessage({ ready: true });
})().catch((e) => parentPort.postMessage({ fatal: String(e && e.message ? e.message : e) }));
`;

interface Job {
  readonly id: number;
  readonly program: string;
  readonly memoryMb: number;
  readonly deadline: number;
}

type Reply = { id: number; text: string } | { id: number; error: string };

/**
 * Runs JavaScript written by a workspace (workflow code steps) inside QuickJS compiled to
 * WebAssembly, in a worker thread. The code gets `input` (JSON) and returns JSON. It has no
 * network, no files, no modules and no platform access; memory is capped; the run is interrupted
 * at its deadline, and the thread is terminated if it does not stop by itself.
 */
export class CodeRunner {
  private worker: Promise<Worker> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private next = 0;
  private readonly paths: { core: string; variant: string };

  private constructor() {
    const req = createRequire(import.meta.url);
    this.paths = {
      core: pathToFileURL(req.resolve('quickjs-emscripten-core')).href,
      variant: pathToFileURL(req.resolve('@jitl/quickjs-wasmfile-release-sync')).href,
    };
  }

  static async create(): Promise<CodeRunner> {
    const r = new CodeRunner();
    await r.start();
    return r;
  }

  private start(): Promise<Worker> {
    this.worker ??= new Promise<Worker>((resolve, reject) => {
      const w = new Worker(WORKER_SOURCE, { eval: true, workerData: this.paths, resourceLimits: { maxOldGenerationSizeMb: 128 } });
      const onMessage = (m: { ready?: boolean; fatal?: string }): void => {
        if (m.ready) {
          w.off('message', onMessage);
          resolve(w);
        } else if (m.fatal !== undefined) reject(new Error(`code sandbox failed to start: ${m.fatal}`));
      };
      w.on('message', onMessage);
      w.once('error', reject);
      w.unref();
    });
    return this.worker;
  }

  /** One run at a time per runner; callers queue. */
  run(source: string, input: unknown, limits: CodeLimits): Promise<unknown> {
    const job = this.queue.then(() => this.execute(source, input, limits));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async execute(source: string, input: unknown, limits: CodeLimits): Promise<unknown> {
    const worker = await this.start();
    // The input travels as a JSON string literal, so it cannot break out of the program.
    const program = `"use strict";
const input = JSON.parse(${JSON.stringify(JSON.stringify(input ?? null))});
const result = (function (input) {
${source}
})(input);
JSON.stringify(result === undefined ? null : result);`;
    const job: Job = { id: ++this.next, program, memoryMb: limits.memoryMb ?? 32, deadline: Date.now() + limits.timeoutMs };
    const reply = await new Promise<Reply | 'timeout' | Error>((resolve) => {
      const timer = setTimeout(() => {
        worker.off('message', onMessage);
        resolve('timeout');
      }, limits.timeoutMs + GRACE_MS);
      const onMessage = (m: Reply): void => {
        if (m.id !== job.id) return;
        clearTimeout(timer);
        worker.off('message', onMessage);
        resolve(m);
      };
      worker.on('message', onMessage);
      worker.once('error', (e: unknown) => {
        clearTimeout(timer);
        resolve(e instanceof Error ? e : new Error(String(e)));
      });
      worker.postMessage(job);
    });
    if (reply === 'timeout' || reply instanceof Error) {
      // The code did not stop by itself: throw the thread away and start a fresh one.
      this.worker = undefined;
      await worker.terminate();
      if (reply instanceof Error) throw new DomainError('EXTENSION_FAILED', `The code sandbox failed: ${reply.message}`);
      throw new DomainError('EXTENSION_FAILED', `The code ran longer than ${limits.timeoutMs} ms`);
    }
    if ('error' in reply) {
      if (Date.now() >= job.deadline || /interrupted/i.test(reply.error))
        throw new DomainError('EXTENSION_FAILED', `The code ran longer than ${limits.timeoutMs} ms`);
      if (/out of memory/i.test(reply.error)) throw new DomainError('EXTENSION_FAILED', 'The code used too much memory');
      throw new DomainError('EXTENSION_FAILED', `The code failed: ${reply.error.slice(0, 2000)}`);
    }
    if (Buffer.byteLength(reply.text) > (limits.maxOutputBytes ?? 1_000_000))
      throw new DomainError('EXTENSION_FAILED', 'The code returned too much data');
    return JSON.parse(reply.text) as unknown;
  }

  async close(): Promise<void> {
    const w = this.worker;
    this.worker = undefined;
    if (w) await (await w).terminate();
  }
}
