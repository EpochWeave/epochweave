import type { ResolvedComponent } from '@ew/platform/layering';
import { eventEngineType, FORM_FIELD_ENGINE_TYPE, recordEngineType, type EngineType } from '@ew/shared/contracts';
import { Scope, fieldsOf, type Links } from '../domain/variables';
import { personOf, type RunRow } from './rows';

/** What the first step of a run sees: what started it, and who. */
export function startScope(run: RunRow, components: ReadonlyMap<string, ResolvedComponent>, today: string, links: Links): Scope {
  const t = run.trigger;
  const recordType = t.object !== undefined ? recordEngineType(fieldsOf(components, t.object)) : undefined;
  const dt = run.definition.trigger;
  const payloadType: EngineType | undefined =
    dt.type === 'webhook' || dt.type === 'connector'
      ? { record: Object.fromEntries(Object.entries(dt.fields).map(([k, ty]) => [k, FORM_FIELD_ENGINE_TYPE[ty]])) }
      : undefined;
  const eventType = t.type === 'moduleEvent' && t.eventFields ? eventEngineType(t.eventFields) : undefined;
  return new Scope(
    {
      today: 'date',
      startedBy: 'text',
      ...(recordType && t.record !== undefined && t.record !== null ? { record: recordType } : {}),
      ...(recordType && t.records ? { records: { list: recordType } } : {}),
      ...(recordType && t.before ? { before: recordType } : {}),
      ...(t.type === 'schedule' ? { scheduledAt: 'text' } : {}),
      ...(payloadType ? { payload: payloadType } : {}),
      ...(eventType ? { event: eventType } : {}),
    },
    {
      event: eventType ? (t.payload ?? null) : null,
      today: today,
      startedBy: personOf(run.actor) ?? null,
      records: t.records ?? null,
      record: t.record ?? null,
      before: t.before ?? null,
      scheduledAt: t.scheduledAt ?? null,
      payload: t.payload ?? null,
    },
    t.object !== undefined ? { record: t.object, before: t.object, records: t.object } : {},
    links,
  );
}
