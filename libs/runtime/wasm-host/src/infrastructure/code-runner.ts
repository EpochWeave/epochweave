import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import { DomainError } from '@ew/shared/utils';

export interface CodeLimits {
  /** Wall-clock budget; the interpreter is interrupted at the deadline. */
  readonly timeoutMs: number;
  readonly memoryMb?: number;
  /** Largest JSON result in bytes. */
  readonly maxOutputBytes?: number;
}

/**
 * Runs JavaScript written by a workspace (workflow code steps) inside QuickJS compiled to
 * WebAssembly. The code gets `input` (JSON) and returns JSON. It has no network, no files, no
 * modules and no platform access; memory is capped and the run is interrupted at its deadline.
 */
export class CodeRunner {
  private constructor(private readonly quickjs: QuickJSWASMModule) {}

  static async create(): Promise<CodeRunner> {
    return new CodeRunner(await newQuickJSWASMModuleFromVariant(variant));
  }

  run(source: string, input: unknown, limits: CodeLimits): unknown {
    const runtime = this.quickjs.newRuntime();
    try {
      runtime.setMemoryLimit((limits.memoryMb ?? 32) * 1024 * 1024);
      runtime.setMaxStackSize(1024 * 1024);
      const deadline = Date.now() + limits.timeoutMs;
      runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline));
      const vm = runtime.newContext();
      try {
        // The input travels as a JSON string literal, so it cannot break out of the program.
        const program = `"use strict";
const input = JSON.parse(${JSON.stringify(JSON.stringify(input ?? null))});
const result = (function (input) {
${source}
})(input);
JSON.stringify(result === undefined ? null : result);`;
        const r = vm.evalCode(program, 'step.js');
        if (r.error) {
          const err = vm.dump(r.error) as { name?: string; message?: string } | string;
          r.error.dispose();
          const message = typeof err === 'string' ? err : `${err.name ?? 'Error'}: ${err.message ?? ''}`;
          if (Date.now() >= deadline || /interrupted/i.test(message))
            throw new DomainError('EXTENSION_FAILED', `The code ran longer than ${limits.timeoutMs} ms`);
          if (/out of memory/i.test(message)) throw new DomainError('EXTENSION_FAILED', 'The code used too much memory');
          throw new DomainError('EXTENSION_FAILED', `The code failed: ${message.slice(0, 2000)}`);
        }
        const text = vm.getString(r.value);
        r.value.dispose();
        if (Buffer.byteLength(text) > (limits.maxOutputBytes ?? 1_000_000))
          throw new DomainError('EXTENSION_FAILED', 'The code returned too much data');
        return JSON.parse(text) as unknown;
      } finally {
        vm.dispose();
      }
    } finally {
      runtime.dispose();
    }
  }
}
