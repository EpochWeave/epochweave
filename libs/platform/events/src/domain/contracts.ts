import type { z } from 'zod';

/** A versioned event type. A version's meaning never changes; breaking changes get a new version. */
export interface EventContract<P = unknown> {
  readonly type: string;
  readonly version: number;
  readonly payload: z.ZodType<P>;
}

export function defineEvent<P>(type: string, version: number, payload: z.ZodType<P>): EventContract<P> {
  if (!/^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9]+)+$/.test(type)) throw new Error(`Invalid event type "${type}"`);
  if (!Number.isInteger(version) || version < 1) throw new Error(`Invalid version ${version} for ${type}`);
  return { type, version, payload };
}

export class EventRegistry {
  private readonly contracts = new Map<string, EventContract>();

  register(...contracts: EventContract[]): this {
    for (const c of contracts) {
      const key = `${c.type}@${c.version}`;
      if (this.contracts.has(key)) throw new Error(`Event ${key} is registered twice`);
      this.contracts.set(key, c);
    }
    return this;
  }

  get(type: string, version: number): EventContract | undefined {
    return this.contracts.get(`${type}@${version}`);
  }

  /** Validate a payload against its contract; unknown types are refused. */
  validate(type: string, version: number, payload: unknown): { ok: true } | { ok: false; error: string } {
    const c = this.get(type, version);
    if (!c) return { ok: false, error: `no contract for ${type}@${version}` };
    const r = c.payload.safeParse(payload);
    return r.success ? { ok: true } : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ') };
  }
}
