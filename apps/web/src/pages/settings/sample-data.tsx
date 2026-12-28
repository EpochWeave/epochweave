import { Button, SimpleDialog, Spinner } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import { countOf, totalRecords, type SamplePreview, type SampleStatus } from '../../domain/sample-data';
import { SettingRow, SettingsGroup, SettingsPage } from './rows';

const RUNNING = { load: 'Loading sample data', reset: 'Resetting sample data', remove: 'Removing sample data' } as const;

/**
 * Settings > Sample data (ADR 0045): fill the workspace with the records its setup defines for a demo,
 * put them back as they were after one, and remove them before handing over.
 */
export function SampleDataSettings(): ReactElement {
  const status = useRead<SampleStatus>('sampleData.status');
  const load = useWrite<Record<string, never>>('sampleData.load');
  const [asking, setAsking] = useState<'reset' | 'remove'>();
  if (status.isLoading) return <Loading />;
  if (!status.data) return <ErrorNote error={status.error} />;
  const { defined, loaded, running, error } = status.data;
  if (defined.length === 0 && loaded.length === 0)
    return (
      <p className="max-w-[70ch] text-ink-muted">
        Nothing in this workspace’s setup defines sample data. A module can bring some, or a change to the setup can add it.
      </p>
    );
  return (
    <SettingsPage>
      <SettingsGroup
        title="Sample data"
        description="Believable records for a demo. Loading them sends no email or message, and starts no workflow."
      >
        {defined.map((s) => (
          <SettingRow key={s.id} label={s.name} description={s.description}>
            {() => <span className="text-ink-muted">{countOf(s.records, 'record')}</span>}
          </SettingRow>
        ))}
        <div className="flex flex-wrap items-center gap-3 px-[18px] py-3.5">
          {running !== null ? (
            <p role="status" className="flex items-center gap-2 text-ink-muted">
              <Spinner />
              {RUNNING[running]}. You can leave this page.
            </p>
          ) : loaded.length === 0 ? (
            <Button
              disabled={load.isPending}
              onClick={() => {
                load.mutate({});
              }}
            >
              Load sample data
            </Button>
          ) : (
            <>
              {defined.length > 0 ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setAsking('reset');
                  }}
                >
                  Reset
                </Button>
              ) : null}
              <Button
                variant="destructive"
                onClick={() => {
                  setAsking('remove');
                }}
              >
                Remove
              </Button>
            </>
          )}
        </div>
      </SettingsGroup>
      {load.error ? <ErrorNote error={load.error} /> : null}
      {error !== null ? (
        <p role="alert" className="max-w-[880px] rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused">
          The last request changed nothing. {error}
        </p>
      ) : null}
      {loaded.length > 0 ? (
        <SettingsGroup title={`In the workspace now: ${countOf(totalRecords(loaded), 'sample record')}`}>
          {loaded.map((o) => (
            <SettingRow key={o.object} label={o.label}>
              {() => <span className="text-ink-muted">{countOf(o.records, 'record')}</span>}
            </SettingRow>
          ))}
        </SettingsGroup>
      ) : null}
      {asking !== undefined ? (
        <RemovalDialog
          action={asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}

/** What removing or resetting would do, and the decision when people's records use sample records. */
function RemovalDialog({ action, onClose }: { action: 'reset' | 'remove'; onClose: () => void }): ReactElement {
  const preview = useRead<SamplePreview>('sampleData.preview');
  const act = useWrite<{ keepUsed?: boolean }>(`sampleData.${action}`);
  const data = preview.data;
  const conflict = data !== undefined && data.usedTotal > 0;
  const verb = action === 'reset' ? 'Reset' : 'Remove';
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`${verb} sample data?`}
      description={
        action === 'reset'
          ? 'The sample records are removed and loaded again, with days around today. Records people entered stay.'
          : 'The sample records are removed. Records people entered stay.'
      }
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={action === 'remove' ? 'destructive' : 'default'}
            disabled={data === undefined || act.isPending}
            onClick={() => {
              act.mutate(conflict ? { keepUsed: true } : {}, { onSuccess: onClose });
            }}
          >
            {conflict ? `Keep ${countOf(data.kept, 'record')} and ${verb.toLowerCase()} the rest` : verb}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-ink">
        {preview.isLoading ? <Loading /> : null}
        {preview.error ? <ErrorNote error={preview.error} /> : null}
        {data !== undefined && data.changed > 0 ? (
          <p>
            {countOf(data.changed, 'sample record was', 'sample records were')} changed since loading, such as in a demo. Those changes go
            too.
          </p>
        ) : null}
        {conflict ? <Conflicts preview={data} /> : null}
        {act.error ? <ErrorNote error={act.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

function Conflicts({ preview }: { preview: SamplePreview }): ReactElement {
  const { id } = useWorkspace();
  const more = preview.usedTotal - preview.used.length;
  return (
    <>
      <p>
        Records people entered are linked with sample records. Cancel to change those links first, or keep the sample records in use: they
        become ordinary records, together with what they need.
      </p>
      <ul className="flex flex-col divide-y divide-hairline rounded-lg border border-hairline">
        {preview.used.map(({ sample, by }) => (
          <li key={`${sample.id}:${by.id}`} className="px-3 py-2">
            <Link className="font-medium underline" to={`/w/${id}/o/${by.object}/${by.id}`}>
              {by.title || 'Untitled'}
            </Link>{' '}
            is linked with{' '}
            <Link className="underline" to={`/w/${id}/o/${sample.object}/${sample.id}`}>
              {sample.title || 'Untitled'}
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="text-ink-muted">And {countOf(more, 'more link')}.</p> : null}
    </>
  );
}
