import { compareVersions, type ModuleManifest } from '@ew/shared/contracts';
import { satisfies } from './semver';

export class InstallPlanError extends Error {
  override readonly name = 'InstallPlanError';
}

export interface InstallPlan {
  /** Modules to install, dependencies before dependents (the order of their metadata layers). */
  readonly modules: readonly ModuleManifest[];
}

/**
 * Work out which module versions to install for a workspace.
 * - `requested`: module keys (optionally "key@range") the workspace asked for.
 * - `available`: every version the registry offers.
 * System modules are always included. Each module's `requires` are pulled in; the newest version
 * meeting every range is chosen. Order: system modules first, then a deterministic topological order.
 */
export function planInstall(requested: readonly string[], available: readonly ModuleManifest[]): InstallPlan {
  const byKey = new Map<string, ModuleManifest[]>();
  for (const m of available) {
    const list = byKey.get(m.key) ?? [];
    list.push(m);
    byKey.set(m.key, list);
  }
  const ranges = new Map<string, Set<string>>();
  const requiredBy = new Map<string, Set<string>>();
  const addRange = (key: string, range: string, by: string): void => {
    const set = ranges.get(key) ?? new Set<string>();
    set.add(range);
    ranges.set(key, set);
    const who = requiredBy.get(key) ?? new Set<string>();
    who.add(by);
    requiredBy.set(key, who);
  };
  for (const m of available) if (m.tier === 'system') addRange(m.key, '*', 'platform');
  for (const r of requested) {
    const at = r.indexOf('@');
    addRange(at === -1 ? r : r.slice(0, at), at === -1 ? '*' : r.slice(at + 1), 'workspace');
  }

  // Resolve to a fixed point: choosing a version can add new requirements.
  const chosen = new Map<string, ModuleManifest>();
  for (let guard = 0; guard < 1000; guard++) {
    let changed = false;
    for (const [key, rs] of ranges) {
      const candidates = (byKey.get(key) ?? []).filter((m) => [...rs].every((r) => satisfies(m.version, r)));
      if (candidates.length === 0) {
        const who = [...(requiredBy.get(key) ?? [])].join(', ');
        if (!byKey.has(key)) throw new InstallPlanError(`Module "${key}" (needed by ${who}) is not in the registry`);
        throw new InstallPlanError(`No version of "${key}" meets ${[...rs].join(' and ')} (needed by ${who})`);
      }
      const best = candidates.sort((a, b) => compareVersions(b.version, a.version))[0];
      if (best === undefined) continue;
      if (chosen.get(key)?.version !== best.version) {
        chosen.set(key, best);
        changed = true;
        for (const [dep, range] of Object.entries(best.requires)) {
          if (!ranges.get(dep)?.has(range)) addRange(dep, range, key);
        }
      }
    }
    if (!changed) break;
  }

  // Topological order, system modules first, ties by key.
  const ordered: ModuleManifest[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (m: ModuleManifest, path: string[]): void => {
    const s = state.get(m.key);
    if (s === 'done') return;
    if (s === 'visiting') throw new InstallPlanError(`Modules require each other: ${[...path, m.key].join(' -> ')}`);
    state.set(m.key, 'visiting');
    for (const dep of Object.keys(m.requires).sort()) {
      const d = chosen.get(dep);
      if (d) visit(d, [...path, m.key]);
    }
    state.set(m.key, 'done');
    ordered.push(m);
  };
  const all = [...chosen.values()].sort((a, b) =>
    (a.tier === 'system') === (b.tier === 'system') ? a.key.localeCompare(b.key) : a.tier === 'system' ? -1 : 1,
  );
  for (const m of all) visit(m, []);
  return { modules: ordered };
}
