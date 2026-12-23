/** What a Wasm module asks for, read from its binary before anything runs. */
export interface WasmInfo {
  readonly imports: readonly { module: string; name: string; kind: 'function' | 'table' | 'memory' | 'global' | 'tag' }[];
  readonly exports: readonly { name: string; kind: 'function' | 'table' | 'memory' | 'global' | 'tag' }[];
  readonly memories: readonly { imported: boolean; minPages: number; maxPages?: number; shared: boolean; memory64: boolean }[];
}

const KINDS = ['function', 'table', 'memory', 'global', 'tag'] as const;

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  byte(): number {
    if (this.pos >= this.b.length) throw new Error('unexpected end of module');
    return this.b[this.pos++] ?? 0;
  }
  /** Unsigned LEB128 (up to 64 bits, returned as a number; pages fit). */
  uleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const x = this.byte();
      result += (x & 0x7f) * 2 ** shift;
      if ((x & 0x80) === 0) return result;
      shift += 7;
      if (shift > 63) throw new Error('integer too long');
    }
  }
  name(): string {
    const n = this.uleb();
    if (this.pos + n > this.b.length) throw new Error('name past the end');
    const s = new TextDecoder('utf-8', { fatal: true }).decode(this.b.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  limits(): { minPages: number; maxPages?: number; shared: boolean; memory64: boolean } {
    const flags = this.byte();
    if (flags > 0x07) throw new Error(`unknown limits flags ${flags}`);
    const minPages = this.uleb();
    const maxPages = flags & 1 ? this.uleb() : undefined;
    return { minPages, ...(maxPages !== undefined ? { maxPages } : {}), shared: (flags & 2) !== 0, memory64: (flags & 4) !== 0 };
  }
}

/** Read imports, exports and memory limits. Throws on anything that is not a well-formed module header. */
export function inspectWasm(bytes: Uint8Array): WasmInfo {
  const r = new Reader(bytes);
  const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  for (const h of header) if (r.byte() !== h) throw new Error('not a WebAssembly module (version 1)');
  const imports: WasmInfo['imports'][number][] = [];
  const exports: WasmInfo['exports'][number][] = [];
  const memories: WasmInfo['memories'][number][] = [];
  while (r.pos < bytes.length) {
    const id = r.byte();
    const size = r.uleb();
    const end = r.pos + size;
    if (end > bytes.length) throw new Error('section past the end');
    if (id === 2) {
      for (let n = r.uleb(); n > 0; n--) {
        const module = r.name();
        const name = r.name();
        const k = r.byte();
        const kind = KINDS[k];
        if (!kind) throw new Error(`unknown import kind ${k}`);
        if (kind === 'function') r.uleb();
        else if (kind === 'table') {
          r.byte();
          r.limits();
        } else if (kind === 'memory') memories.push({ imported: true, ...r.limits() });
        else if (kind === 'global') {
          r.byte();
          r.byte();
        } else {
          r.byte();
          r.uleb();
        }
        imports.push({ module, name, kind });
      }
    } else if (id === 5) {
      for (let n = r.uleb(); n > 0; n--) memories.push({ imported: false, ...r.limits() });
    } else if (id === 7) {
      for (let n = r.uleb(); n > 0; n--) {
        const name = r.name();
        const k = r.byte();
        const kind = KINDS[k];
        if (!kind) throw new Error(`unknown export kind ${k}`);
        r.uleb();
        exports.push({ name, kind });
      }
    }
    r.pos = end;
  }
  return { imports, exports, memories };
}

/** Namespaces a plugin may import from: the Extism kernel and our scoped host functions. */
export const ALLOWED_IMPORT_MODULES = ['extism:host/env', 'extism:host/user'] as const;

/**
 * Why a plugin may not run, or [] when it may. Every memory must declare a maximum within the
 * limit (the runtime does not cap a plugin's own memory), and nothing else may be imported.
 */
export function pluginProblems(info: WasmInfo, limits: { maxPages: number; hostFunctions: readonly string[] }): string[] {
  const out: string[] = [];
  for (const i of info.imports) {
    if (!(ALLOWED_IMPORT_MODULES as readonly string[]).includes(i.module))
      out.push(`imports ${i.module}.${i.name}, which plugins may not use`);
    else if (i.module === 'extism:host/user' && !limits.hostFunctions.includes(i.name))
      out.push(`imports host function "${i.name}", which does not exist`);
  }
  if (info.memories.length === 0) out.push('has no memory');
  for (const m of info.memories) {
    if (m.imported) out.push('imports its memory');
    if (m.shared) out.push('uses shared memory');
    if (m.memory64) out.push('uses 64-bit memory');
    if (m.minPages > limits.maxPages) out.push(`needs ${m.minPages} pages of memory at start; the limit is ${limits.maxPages}`);
  }
  return out;
}

function uleb(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    out.push(b);
  } while (v > 0);
  return out;
}

/**
 * The module with every defined memory capped at `maxPages` (an existing smaller maximum stays).
 * The engine then refuses to grow memory past the cap, whatever the plugin was built with.
 * Only the memory section changes; every other byte is copied.
 */
export function capMemory(bytes: Uint8Array, maxPages: number): Uint8Array {
  const r = new Reader(bytes);
  const out: number[] = [...bytes.subarray(0, 8)];
  r.pos = 8;
  while (r.pos < bytes.length) {
    const start = r.pos;
    const id = r.byte();
    const size = r.uleb();
    const bodyStart = r.pos;
    const end = bodyStart + size;
    if (id !== 5) {
      for (let i = start; i < end; i++) out.push(bytes[i] ?? 0);
      r.pos = end;
      continue;
    }
    const body: number[] = [];
    const count = r.uleb();
    body.push(...uleb(count));
    for (let i = 0; i < count; i++) {
      const l = r.limits();
      if (l.shared || l.memory64) throw new Error('shared and 64-bit memories are not allowed');
      const max = Math.min(l.maxPages ?? maxPages, maxPages);
      if (l.minPages > max) throw new Error(`memory needs ${l.minPages} pages at start; the limit is ${maxPages}`);
      body.push(0x01, ...uleb(l.minPages), ...uleb(max));
    }
    out.push(5, ...uleb(body.length), ...body);
    r.pos = end;
  }
  return Uint8Array.from(out);
}
