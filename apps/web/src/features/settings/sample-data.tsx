import { Button, EmptyState, SimpleDialog, Spinner, cn, Loading, TextSkeleton, BoxSkeleton } from '@ew/ui/components';
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router';
import { IconByName } from '../../shared/ui/icons';
import { objectIcon } from '../../shared/ui/own-icon';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { countOf, sampleKinds, totalRecords, type SamplePreview, type SampleStatus } from '../../shared/metadata/sample-data';
import { SettingsPage } from '../../shared/ui/settings-rows';

const RUNNING = { load: 'Loading sample data', reset: 'Resetting sample data', remove: 'Removing sample data' } as const;

/**
 * Settings > Sample data (ADR 0045): fill the workspace with the records its setup defines for a demo,
 * put them back as they were after one, and remove them before handing over.
 */
export function SampleDataSettings(): ReactElement {
  const { id, meta } = useWorkspace();
  const status = useRead<SampleStatus>('sampleData.status');
  const load = useWrite<Record<string, never>>('sampleData.load');
  const [asking, setAsking] = useState<'reset' | 'remove'>();
  if (status.isLoading)
    return (
      <Loading className="flex flex-col gap-8">
        <div className="flex max-w-[880px] flex-col rounded-xl border border-hairline bg-surface px-5 pb-4 pt-5">
          <div className="text-lg">
            <TextSkeleton className="w-52" />
          </div>
          <TextSkeleton className="w-80" />
        </div>
        <BoxSkeleton className="h-8 w-40 rounded-lg opacity-60" />
      </Loading>
    );
  if (!status.data) return <ErrorNote error={status.error} />;
  const { defined, loaded, running, error } = status.data;
  if (defined.length === 0 && loaded.length === 0)
    return <EmptyState title="No sample data">A module can bring some, or a change to the setup can add it.</EmptyState>;
  const busy = running !== null;
  return (
    <SettingsPage>
      {defined.map((set) => (
        <section key={set.id} aria-label={set.name} className="flex max-w-[880px] flex-col rounded-xl border border-hairline bg-surface">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 pb-4 pt-5">
            <div className="min-w-0 flex-[1_1_18rem]">
              <h3 className="text-lg font-semibold tracking-tight text-ink">{set.name}</h3>
              {set.description !== undefined ? <p className="mt-0.5 max-w-[60ch] text-ink-muted">{set.description}</p> : null}
            </div>
            <span className="ew-figures text-ink-muted">{countOf(set.records, 'record')}</span>
          </div>
          {/* Once loaded, what is there says the same. */}
          {loaded.length === 0 ? <Kinds kinds={sampleKinds(meta, set.id)} className="border-t border-hairline" /> : null}
        </section>
      ))}
      {busy || loaded.length === 0 || load.error !== null || error !== null ? (
        <section aria-label="What to do" className="flex max-w-[880px] flex-col gap-3">
          {busy ? (
            <p role="status" className="flex items-center gap-2.5 rounded-xl bg-attention-soft px-5 py-4 text-ink">
              <Spinner />
              {RUNNING[running]}. You can leave this page.
            </p>
          ) : loaded.length === 0 ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button
                disabled={load.isPending}
                onClick={() => {
                  load.mutate({});
                }}
              >
                Load sample data
              </Button>
              <p className="max-w-[48ch] flex-[1_1_16rem] text-ink-muted">
                Dates fall around today. Nobody gets an email or a message, and no workflow starts.
              </p>
            </div>
          ) : null}
          {load.error ? <ErrorNote error={load.error} /> : null}
          {error !== null ? (
            <p role="alert" className="rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused">
              The last request changed nothing. {error}
            </p>
          ) : null}
        </section>
      ) : null}
      {loaded.length > 0 ? (
        <section className="flex max-w-[880px] flex-col gap-3">
          <h3 className="text-[15px] font-semibold text-ink">In the workspace now: {countOf(totalRecords(loaded), 'sample record')}</h3>
          <Kinds
            kinds={loaded.map((o) => ({
              object: o.object,
              label: o.records === 1 ? (meta.object(o.object)?.props.labelSingular ?? o.label) : o.label,
              records: o.records,
              icon: objectIcon(meta.object(o.object)?.props ?? { labelSingular: o.label }),
              // Lines and messages have no list of their own.
              to: meta.object(o.object)?.props.hidden === true ? undefined : `/w/${id}/o/${o.object}`,
            }))}
            className="rounded-xl border border-hairline bg-surface"
          />
          {busy ? null : (
            <div className="grid gap-3 sm:grid-cols-2">
              {defined.length > 0 ? (
                <Choice text="Put everything back as it was, with dates around today. Do this before each demo.">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setAsking('reset');
                    }}
                  >
                    Reset
                  </Button>
                </Choice>
              ) : null}
              <Choice text="Take the sample records out before you hand over. What people entered stays.">
                <Button
                  variant="destructive"
                  onClick={() => {
                    setAsking('remove');
                  }}
                >
                  Remove
                </Button>
              </Choice>
            </div>
          )}
        </section>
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

interface Kind {
  readonly object: string;
  readonly label: string;
  readonly records: number;
  readonly icon: string | undefined;
  readonly to?: string | undefined;
}

/** How many records of each kind, a tile each; those with a list open it. */
function Kinds({ kinds, className }: { kinds: readonly Kind[]; className?: string }): ReactElement | null {
  if (kinds.length === 0) return null;
  const tile = 'flex h-full items-center gap-3 px-5 py-3.5';
  return (
    <ul className={cn('grid grid-cols-2 overflow-hidden sm:grid-cols-3 lg:grid-cols-4', className)}>
      {kinds.map((k) => {
        const body = (
          <>
            <IconByName name={k.icon} className="size-5 shrink-0 text-ink-muted" strokeWidth={1.6} />
            <span className="min-w-0">
              <span className="ew-figures block text-xl font-semibold leading-tight text-ink">{k.records.toLocaleString('en')}</span>
              <span className="block truncate text-ink-muted">{k.label}</span>
            </span>
          </>
        );
        return (
          <li key={k.object} className="min-w-0">
            {k.to !== undefined ? (
              <Link to={k.to} className={cn(tile, 'transition-colors hover:bg-sunken')}>
                {body}
              </Link>
            ) : (
              <div className={tile}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** An action with what comes of it. */
const Choice = ({ text, children }: { text: string; children: ReactNode }): ReactElement => (
  <div className="flex items-center justify-between gap-4 rounded-xl border border-hairline bg-surface px-5 py-4">
    <p className="max-w-[36ch] text-ink-muted">{text}</p>
    <span className="shrink-0">{children}</span>
  </div>
);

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
        {preview.isLoading ? (
          <Loading label="Looking for changes">
            <TextSkeleton className="w-full" />
            <TextSkeleton className="w-3/5" />
          </Loading>
        ) : null}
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
