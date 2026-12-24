import type { EngineBackend } from '../application/engine';

interface EngineExports {
  memory: WebAssembly.Memory;
  ew_alloc(len: number): number;
  ew_free(ptr: number, len: number): void;
  ew_calculate(opPtr: number, opLen: number, inPtr: number, inLen: number): bigint;
}

function isEngineExports(x: WebAssembly.Exports): x is WebAssembly.Exports & EngineExports {
  return (
    x['memory'] instanceof WebAssembly.Memory &&
    typeof x['ew_alloc'] === 'function' &&
    typeof x['ew_free'] === 'function' &&
    typeof x['ew_calculate'] === 'function'
  );
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Instantiate the engine from its WebAssembly bytes. Works in Node, browsers and other WASM hosts. */
export async function createWasmBackend(bytes: BufferSource): Promise<EngineBackend> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports;
  if (!isEngineExports(exp)) throw new Error('ew-kernel.wasm does not export the engine ABI');

  const write = (s: string): [number, number] => {
    const b = encoder.encode(s);
    const ptr = exp.ew_alloc(b.length);
    new Uint8Array(exp.memory.buffer, ptr, b.length).set(b);
    return [ptr, b.length];
  };

  return {
    name: 'wasm',
    calculate(op: string, inputJson: string): string {
      const [opPtr, opLen] = write(op);
      const [inPtr, inLen] = write(inputJson);
      try {
        const packed = exp.ew_calculate(opPtr, opLen, inPtr, inLen);
        const ptr = Number(packed >> 32n);
        const len = Number(packed & 0xffffffffn);
        if (ptr === 0) throw new Error('engine allocation failed');
        const text = decoder.decode(new Uint8Array(exp.memory.buffer, ptr, len).slice());
        exp.ew_free(ptr, len);
        return text;
      } finally {
        exp.ew_free(opPtr, opLen);
        exp.ew_free(inPtr, inLen);
      }
    },
  };
}
