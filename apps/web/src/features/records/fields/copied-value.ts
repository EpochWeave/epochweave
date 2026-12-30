import type { FieldInfo } from '../../../shared/metadata/metadata';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';

/**
 * What a field that is copied from a linked record will hold if it is left empty, to show in its box:
 * the value as it is now, or "Automatic" while no record is picked or its value cannot be seen.
 */
export function useCopiedValue(field: FieldInfo, beside: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const { meta, settings } = useWorkspace();
  const [link = '', source = ''] = field.props.fillFrom?.split('.') ?? [];
  const object = meta.field(field.props.object, link)?.props.target;
  const id = beside?.[link];
  const picked = useRead<RecordJson>(
    'records.get',
    { object, id },
    { enabled: object !== undefined && typeof id === 'string' && id !== '' },
  );
  if (field.props.fillFrom === undefined) return undefined;
  const from = object === undefined ? undefined : meta.field(object, source);
  if (from === undefined) return 'Automatic';
  const value = picked.data?.values[source];
  const money = from.props.type === 'money' ? (value as { amount?: unknown; currency?: unknown } | null | undefined) : undefined;
  // The box says its currency itself.
  const plain = money != null && money.currency === field.props.currency;
  return (
    displayValue(plain ? { ...from.props, type: 'decimal' } : from.props, plain ? money.amount : value, { timeZone: settings.timeZone }) ||
    'Automatic'
  );
}
