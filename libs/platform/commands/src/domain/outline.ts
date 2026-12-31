import type { ResolvedComponent } from '@ew/platform/layering';

type Component = Pick<ResolvedComponent, 'id' | 'type' | 'props'>;
type States = Readonly<Record<string, { readonly label?: string; readonly on?: Readonly<Record<string, { readonly target?: string }>> }>>;

const KEPT = ['key', 'label', 'type', 'required', 'unique', 'target', 'options', 'currency', 'fillFrom', 'sequence'] as const;
const NAMED = new Set(['document', 'report', 'workflow', 'screen', 'settings']);

/** The object a component is about: its own key for an object, else the one it names. */
const objectOf = ({ type, props }: Component): unknown => (type === 'object' ? props['key'] : props['object']);

/** The components that say how one object works: its fields, stages, rules, views and documents. */
export function aboutObject<T extends Component>(components: readonly T[], object: string): T[] {
  return components.filter((c) => objectOf(c) === object);
}

/** What a workspace has, short enough to read whole: objects with their fields and stages, and the names of the rest. */
export function outline(components: readonly Component[]): Record<string, unknown> {
  const shown = components.filter((c) => c.props['hidden'] !== true);
  const worked = new Set(
    components
      .filter((c) => c.type === 'model' && c.props['purpose'] === 'calculation')
      .flatMap((c) =>
        (Array.isArray(c.props['outputs']) ? c.props['outputs'] : []).map((f) => `${String(c.props['object'])}.${String(f)}`),
      ),
  );
  const objects = shown
    .filter((c) => c.type === 'object')
    .map((o) => {
      const key = String(o.props['key']);
      const flow = shown.find((c) => c.type === 'flow' && c.props['object'] === key);
      return {
        key,
        name: o.props['labelSingular'],
        plural: o.props['labelPlural'],
        fields: shown
          .filter((c) => c.type === 'field' && c.props['object'] === key)
          .map((f) => ({
            ...Object.fromEntries(KEPT.filter((k) => f.props[k] !== undefined).map((k) => [k, f.props[k]])),
            ...(worked.has(`${key}.${String(f.props['key'])}`) ? { calculated: true } : {}),
          })),
        ...(flow
          ? {
              stages: Object.entries((flow.props['states'] ?? {}) as States).map(([state, s]) => ({
                key: state,
                name: s.label ?? state,
                moves: Object.fromEntries(Object.entries(s.on ?? {}).map(([event, m]) => [event, m.target])),
              })),
            }
          : {}),
      };
    });
  const others = shown.filter((c) => NAMED.has(c.type)).map((c) => ({ id: c.id, name: c.props['name'] ?? c.props['label'] }));
  return { objects, others };
}
