import type { ExistingObject } from '@ew/composer/blueprint';

interface Component {
  readonly id: string;
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The workspace's objects, fields and flows, as the composer compares and extends them. */
export function existingObjects(components: readonly Component[]): ExistingObject[] {
  const objects = components.filter((c) => c.type === 'object' && c.props['hidden'] !== true);
  const calculated = new Set(
    components
      .filter((c) => c.type === 'model' && c.props['purpose'] === 'calculation' && Array.isArray(c.props['outputs']))
      .flatMap((c) => (c.props['outputs'] as unknown[]).map((field) => `${str(c.props['object'])}.${str(field)}`)),
  );
  return objects.map((o) => {
    const key = str(o.props['key']);
    const fields = components
      .filter((c) => c.type === 'field' && c.props['object'] === key && c.props['hidden'] !== true)
      .map((c) => ({
        key: str(c.props['key']),
        label: str(c.props['label']),
        type: str(c.props['type']),
        ...(c.props['required'] === true ? { required: true } : {}),
        ...(Array.isArray(c.props['options']) ? { options: c.props['options'] as { id: string; label: string }[] } : {}),
        ...(typeof c.props['currency'] === 'string' ? { currency: c.props['currency'] } : {}),
        ...(typeof c.props['target'] === 'string' ? { target: c.props['target'] } : {}),
        ...(calculated.has(`${key}.${str(c.props['key'])}`) ? { calculated: true } : {}),
      }));
    const flow = components.find((c) => c.type === 'flow' && c.props['object'] === key);
    const title = str(o.props['titleField']);
    const states = (flow?.props['states'] ?? {}) as Record<string, { label?: string; on?: Record<string, { label?: string }> }>;
    return {
      key,
      labelSingular: str(o.props['labelSingular']),
      labelPlural: str(o.props['labelPlural']),
      ...(title !== '' ? { titleField: title } : {}),
      fields: fields.filter((f) => f.type !== 'status'),
      ...(flow ? { statusField: str(flow.props['field']) || 'status' } : {}),
      ...(flow
        ? {
            flow: {
              states: Object.entries(states).map(([k, s]) => ({ key: k, label: s.label ?? k })),
              moves: Object.values(states).flatMap((s) =>
                Object.entries(s.on ?? {}).map(([event, m]) => ({ event, label: m.label ?? event })),
              ),
            },
          }
        : {}),
    };
  });
}
