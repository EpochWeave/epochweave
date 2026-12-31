import type { FieldInfo } from '../../../shared/metadata/metadata';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import { TextSkeleton } from '@ew/ui/components';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import { useRelationTitles } from '../views/relation-titles';
import { BlockFrame } from './block-frame';
import type { LayoutElement } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { Conversation, Runs, Timeline } from './activity-blocks';
import { LinesBlock } from './lines-block';
import { Related } from './related-block';
import { DocumentBlock } from './document-block';

export interface Page {
  readonly records: RecordJson[];
}

/** Draw one block of a record layout. */
export function Block({
  element,
  record,
  compact,
}: {
  element: LayoutElement;
  record: RecordJson;
  compact?: boolean;
}): ReactElement | null {
  switch (element.block) {
    case 'highlights':
      return <Highlights element={element} record={record} />;
    case 'related':
      return <Related element={element} record={record} />;
    case 'lines':
      return <LinesBlock element={element} record={record} />;
    case 'document':
      return <DocumentBlock element={element} record={record} />;
    case 'conversation':
      return <Conversation element={element} record={record} />;
    case 'timeline':
      return <Timeline record={record} {...(compact === true ? { limit: 5 } : {})} />;
    case 'runs':
      return <Runs record={record} />;
    default:
      return null;
  }
}

/** Up to four figures: values of the record, or how many related records there are. */
function Highlights({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement {
  const { meta, settings } = useWorkspace();
  const titles = useRelationTitles(
    (element.figures ?? [])
      .flatMap((f) => (f.field !== undefined ? [meta.field(record.object, f.field)] : []))
      .filter((f): f is FieldInfo => f !== undefined),
    [record.values],
  );
  const figures = (element.figures ?? []).filter((f) => f.field === undefined || meta.field(record.object, f.field) !== undefined);
  return (
    <BlockFrame {...(element.label !== undefined ? { title: element.label } : {})} bare>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
        {figures.map((fig) => {
          if (fig.count !== undefined) return <CountFigure key={fig.id} object={fig.count} record={record} label={fig.label} />;
          const f = meta.field(record.object, fig.field ?? '');
          if (!f) return null;
          const v = displayValue(f.props, record.values[f.props.key], { timeZone: settings.timeZone, relationTitle: titles });
          return (
            <div key={fig.id} className="rounded-[10px] bg-sunken px-3 py-2.5">
              <dt className="truncate text-xs text-ink-muted">{fig.label ?? f.props.label}</dt>
              <dd className="ew-figures mt-0.5 truncate text-[18px] font-semibold text-ink">{v || '—'}</dd>
            </div>
          );
        })}
      </dl>
    </BlockFrame>
  );
}

function CountFigure({ object, record, label }: { object: string; record: RecordJson; label?: string | undefined }): ReactElement | null {
  const { meta } = useWorkspace();
  const via = meta.allFields(object).find((f) => f.props.type === 'relation' && f.props.target === record.object);
  const o = meta.object(object);
  const n = useRead<{ total: number }>(
    'records.count',
    { object, filter: [{ field: via?.props.key ?? '', op: 'eq', value: record.id }] },
    { enabled: via !== undefined },
  );
  if (!via || !o) return null;
  return (
    <div className="rounded-[10px] bg-sunken px-3 py-2.5">
      <dt className="truncate text-xs text-ink-muted">{label ?? o.props.labelPlural}</dt>
      <dd className="ew-figures mt-0.5 text-[18px] font-semibold text-ink">
        {n.isLoading ? <TextSkeleton className="w-8" /> : (n.data?.total ?? '—')}
      </dd>
    </div>
  );
}
