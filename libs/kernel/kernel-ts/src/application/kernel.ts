import { KERNEL_ABI, type KernelOp, type KernelOps } from '../domain/ops';

/** A compiled kernel build: native addon or WebAssembly. Both expose the same JSON entry point. */
export interface KernelBackend {
  readonly name: 'native' | 'wasm';
  calculate(op: string, inputJson: string): string;
}

/** A calculation the kernel refused (bad input, insufficient stock, ...). Codes match DomainError codes. */
export class KernelError extends Error {
  override readonly name = 'KernelError';
  constructor(
    readonly code: string,
    message: string,
    readonly op: string,
  ) {
    super(message);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Typed facade over a backend. Validates the response envelope; never returns partial results. */
export class Kernel {
  constructor(readonly backend: KernelBackend) {}

  /** Raw call: returns the parsed envelope `{ok}` or `{error}` exactly as the kernel produced it. */
  raw(op: string, input: unknown): unknown {
    return JSON.parse(this.backend.calculate(op, JSON.stringify(input))) as unknown;
  }

  call<O extends KernelOp>(op: O, input: KernelOps[O]['input']): KernelOps[O]['output'] {
    const env = this.raw(op, input);
    if (isRecord(env) && 'ok' in env) return env['ok'] as KernelOps[O]['output'];
    if (isRecord(env) && isRecord(env['error'])) {
      const e = env['error'];
      throw new KernelError(typeof e['code'] === 'string' ? e['code'] : 'INTERNAL', typeof e['message'] === 'string' ? e['message'] : 'kernel error', op);
    }
    throw new KernelError('INTERNAL', 'malformed kernel response', op);
  }

  /** Throws if the compiled kernel speaks a different ABI than these bindings. */
  assertAbi(): void {
    const { abi } = this.call('abi.version', {});
    if (abi !== KERNEL_ABI) throw new KernelError('INTERNAL', `kernel ABI ${abi}, bindings expect ${KERNEL_ABI}`, 'abi.version');
  }
}
