import type { ComponentType } from '@ew/shared/contracts';

interface MemberComponent {
  readonly type: ComponentType;
  readonly props: Readonly<Record<string, unknown>>;
}

/** What every page is drawn from: records, and the pages, sidebar, reports and documents made for people. */
const SHOWN: ReadonlySet<ComponentType> = new Set([
  'object',
  'field',
  'view',
  'flow',
  'layout',
  'navigation',
  'screen',
  'report',
  'document',
]);

const pick = (props: MemberComponent['props'], ...keys: string[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((k) => props[k] !== undefined).map((k) => [k, props[k]]));

/**
 * The part of a workspace's setup that members see. How it works inside stays with the people who
 * manage it: members learn which fields are calculated but not the formulas, and which workflows
 * they can start but not the steps.
 */
export function memberMetadata<C extends MemberComponent>(components: readonly C[]): C[] {
  return components.flatMap((c): C[] => {
    if (SHOWN.has(c.type)) return [c];
    if (c.type === 'model' && c.props['on'] === 'save' && c.props['object'] !== undefined)
      return [{ ...c, props: { ...pick(c.props, 'object', 'purpose', 'on', 'enabled'), outputs: filled(c.props), elements: [] } }];
    const trigger = c.type === 'workflow' ? (c.props['trigger'] as { type?: unknown } | undefined) : undefined;
    if (trigger?.type === 'manual') return [{ ...c, props: { ...pick(c.props, 'name', 'enabled', 'trigger'), steps: [] } }];
    return [];
  });
}

/** The values a model writes to the record: those it names, else all of its values. */
function filled(props: MemberComponent['props']): unknown {
  const elements = Array.isArray(props['elements']) ? (props['elements'] as { kind?: unknown; name?: unknown }[]) : [];
  return props['outputs'] ?? elements.filter((e) => e.kind === 'value').map((e) => e.name);
}
