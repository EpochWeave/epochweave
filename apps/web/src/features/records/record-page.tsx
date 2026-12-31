import type { ReactElement } from 'react';
import { useParams } from 'react-router';
import { NotFound, RecordGone, goneReason } from '../../shared/workspace/not-found';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import type { RecordJson } from '../../shared/format/values';
import { RecordFrame } from './page/frame';
import { RecordLoading } from './record-loading';

/** A record's page, drawn from its object's layout (ADR 0018). */
export function RecordPage(): ReactElement {
  const { object = '', id = '' } = useParams();
  const { meta } = useWorkspace();
  const record = useRead<RecordJson>('records.get', { object, id });
  if (!meta.object(object)) return <NotFound />;
  if (goneReason(record.error, '') !== undefined) return <RecordGone object={object} />;
  if (record.error)
    return (
      <div className="p-6">
        <ErrorNote error={record.error} />
      </div>
    );
  if (!record.data) return <RecordLoading object={object} />;
  return <RecordFrame key={record.data.id} loaded={record.data} />;
}
