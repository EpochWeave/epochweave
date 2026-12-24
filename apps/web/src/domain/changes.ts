import type { LayerEntry } from '@ew/shared/contracts';
import type { Component, WorkspaceMeta } from './metadata';

/** One operation of a change set (metadata.apply). */
export type ChangeOp =
  | { op: 'upsertEntry'; entry: LayerEntry }
  | { op: 'removeEntry'; id: string }
  | { op: 'installModule'; module: string; version: string }
  | { op: 'upgradeModule'; module: string; version: string }
  | { op: 'uninstallModule'; module: string };

/** "Due date" -> "dueDate": a key people can read, valid as an identifier. */
export function keyFromLabel(label: string): string {
  const words = label
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // Keys start with a lowercase letter: leading digits and symbols are dropped first.
  const first = words.findIndex((w) => /[a-zA-Z]/.test(w));
  const kept = first < 0 ? [] : [words[first]?.replace(/^[^a-zA-Z]+/, '') ?? '', ...words.slice(first + 1)];
  return kept
    .map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join('')
    .slice(0, 40);
}

/** The property is locked by a lower layer, so this workspace cannot change it. */
export function isLocked(c: Component, prop: string, structural: readonly string[] = []): boolean {
  if (c.definedBy === 'tenant') return false;
  return structural.includes(prop) || c.ownership[prop] === 'locked';
}

function tenantEntry(meta: WorkspaceMeta, id: string): LayerEntry | undefined {
  return meta.resolved.tenantEntries.find((e) => e.id === id);
}

/**
 * Change properties of a component. A component this workspace defined is redefined; one from a
 * module gets (or extends) the workspace's patch, so the module's own value stays underneath and
 * can be restored.
 */
export function changeProps(meta: WorkspaceMeta, c: Component, changes: Record<string, unknown>): ChangeOp {
  const existing = tenantEntry(meta, c.id);
  if (c.definedBy === 'tenant') {
    const base = existing?.op === 'define' ? existing : { op: 'define' as const, id: c.id, type: c.type, props: { ...c.props } };
    return { op: 'upsertEntry', entry: { ...base, props: { ...base.props, ...changes } } };
  }
  const props = { ...(existing?.op === 'patch' ? existing.props : {}), ...changes };
  return { op: 'upsertEntry', entry: { ...(existing?.op === 'patch' ? existing : {}), op: 'patch', id: c.id, props } };
}

/** Drop this workspace's value of some properties, revealing what the layers below say. */
export function restoreProps(meta: WorkspaceMeta, c: Component, props: readonly string[]): ChangeOp | undefined {
  const existing = tenantEntry(meta, c.id);
  if (existing?.op !== 'patch') return undefined;
  const rest = Object.fromEntries(Object.entries(existing.props ?? {}).filter(([k]) => !props.includes(k)));
  const keepsOther = Object.keys(rest).length > 0 || (existing.elements?.length ?? 0) > 0 || (existing.removeElements?.length ?? 0) > 0;
  return keepsOther ? { op: 'upsertEntry', entry: { ...existing, props: rest } } : { op: 'removeEntry', id: c.id };
}

export function defineObject(input: {
  key: string;
  labelSingular: string;
  labelPlural: string;
  description?: string;
  titleField?: string;
}): ChangeOp {
  return {
    op: 'upsertEntry',
    entry: {
      op: 'define',
      id: `object:${input.key}`,
      type: 'object',
      props: {
        key: input.key,
        labelSingular: input.labelSingular,
        labelPlural: input.labelPlural,
        ...(input.description ? { description: input.description } : {}),
        ...(input.titleField !== undefined ? { titleField: input.titleField } : {}),
      },
    },
  };
}

export function defineField(object: string, props: Record<string, unknown> & { key: string }): ChangeOp {
  return { op: 'upsertEntry', entry: { op: 'define', id: `field:${object}.${props.key}`, type: 'field', props: { ...props, object } } };
}

/** Remove a component: delete what this workspace defined; hide what a module defined. */
export function removeComponent(meta: WorkspaceMeta, c: Component): ChangeOp {
  return c.definedBy === 'tenant' ? { op: 'removeEntry', id: c.id } : changeProps(meta, c, { hidden: true });
}
