import { createHash } from 'node:crypto';
import type { WorkflowValue } from '@ew/shared/contracts';

/** A UUID that is always the same for the same parts (version 8, name-based on SHA-256). */
export function stableUuid(...parts: readonly string[]): string {
  const h = createHash('sha256').update(parts.join('\u0000')).digest();
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x80;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

/** Add an ISO 8601 duration (P1DT4H30M) to a time. */
export function addDuration(from: Date, duration: string): Date {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  if (!m) throw new Error(`Invalid duration ${duration}`);
  const [d, h, min, s] = [m[1], m[2], m[3], m[4]].map((x) => Number(x ?? 0)) as [number, number, number, number];
  return new Date(from.getTime() + ((d * 24 + h) * 60 + min) * 60_000 + s * 1000);
}

/** Replace every `{ $formula }` in a value by what `evaluate` returns for it. */
export async function resolveValue(v: WorkflowValue | undefined, evaluate: (formula: string) => Promise<unknown>): Promise<unknown> {
  if (v === undefined || v === null || typeof v !== 'object') return v ?? null;
  if (Array.isArray(v)) return Promise.all(v.map((x) => resolveValue(x, evaluate)));
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === '$formula' && typeof v['$formula'] === 'string') return evaluate(v['$formula']);
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = await resolveValue((v as Record<string, WorkflowValue>)[k], evaluate);
  return out;
}
