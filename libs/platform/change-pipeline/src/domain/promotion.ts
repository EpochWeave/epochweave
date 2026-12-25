import type { ChangeOp, LayerEntry } from '@ew/shared/contracts';
import { deepEqual } from '@ew/shared/utils';

/** One side of a promotion: a workspace's modules (as asked and as planned) and its own layer. */
export interface MetadataSide {
  readonly requested: readonly string[];
  readonly modules: readonly { readonly key: string; readonly version: string }[];
  readonly tenantEntries: readonly LayerEntry[];
}

const keyOf = (requested: string): string => requested.split('@')[0] ?? requested;

/** The modules a side asked for, with the version it runs (planned), by key. */
function asked(side: MetadataSide): Map<string, string> {
  const planned = new Map(side.modules.map((m) => [m.key, m.version]));
  const out = new Map<string, string>();
  for (const r of side.requested) {
    const k = keyOf(r);
    out.set(k, planned.get(k) ?? r.split('@')[1] ?? '');
  }
  return out;
}

const byId = (entries: readonly LayerEntry[]): Map<string, LayerEntry> => new Map(entries.map((e) => [e.id, e]));

/**
 * What a sandbox changed since its base, as one change set for its source (ADR 0029): modules
 * installed, upgraded or removed, and entries of its own layer added, changed or removed. Anything
 * the source also changed since the base is a conflict; then the ops must not be applied.
 */
export function promotionPlan(base: MetadataSide, sandbox: MetadataSide, source: MetadataSide): { ops: ChangeOp[]; conflicts: string[] } {
  const ops: ChangeOp[] = [];
  const conflicts: string[] = [];

  const b = asked(base);
  const s = asked(sandbox);
  const now = asked(source);
  let upgrades = 0;
  for (const key of [...new Set([...b.keys(), ...s.keys()])].sort()) {
    const was = b.get(key);
    const is = s.get(key);
    if (was === is) continue;
    if (now.get(key) !== was) {
      conflicts.push(`Module ${key} also changed in the workspace since the sandbox was made`);
      continue;
    }
    if (was === undefined && is !== undefined) ops.push({ op: 'installModule', module: key, version: is });
    else if (was !== undefined && is === undefined) ops.push({ op: 'uninstallModule', module: key });
    else if (is !== undefined) {
      ops.push({ op: 'upgradeModule', module: key, version: is });
      upgrades++;
    }
  }
  if (upgrades > 1) conflicts.push('More than one module was upgraded in the sandbox; promote one upgrade at a time');

  const be = byId(base.tenantEntries);
  const se = byId(sandbox.tenantEntries);
  const ne = byId(source.tenantEntries);
  for (const id of [...new Set([...be.keys(), ...se.keys()])].sort()) {
    const was = be.get(id);
    const is = se.get(id);
    if (deepEqual(was, is)) continue;
    if (!deepEqual(ne.get(id), was)) {
      conflicts.push(`${id} also changed in the workspace since the sandbox was made`);
      continue;
    }
    ops.push(is === undefined ? { op: 'removeEntry', id } : { op: 'upsertEntry', entry: is });
  }
  return { ops, conflicts };
}
