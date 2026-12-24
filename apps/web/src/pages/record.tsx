import { ActionMenu, Button, OptionSelect, SimpleDialog, StatusBadge, StatusThread, type ThreadState, useToast } from '@ew/ui/components';
import { MoreHorizontal, Table2 } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { describeError } from '../api/client';
import { ErrorNote, Loading, PageHeader, Section } from '../app/ui';
import { useRead, useWorkspace, useWrite } from '../app/workspace';
import { flowStates, type FlowInfo } from '../domain/metadata';
import { asText, displayValue, type RecordJson } from '../domain/values';
import { RecordFields, useRecordForm } from './record-form';
import { recordTitle, useRelationTitles } from './records';

interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly label?: string;
  readonly from: string | null;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

interface HistoryEntry {
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly action: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

/** A flow's states for the status thread. */
export function flowOrder(flow: FlowInfo): ThreadState[] {
  return flowStates(flow).map((st) => ({ key: st.key, label: st.label, ...(st.final ? { final: true } : {}) }));
}

export function RecordPage(): ReactElement {
  const { object = '', id = '' } = useParams();
  const { meta } = useWorkspace();
  const record = useRead<RecordJson>('records.get', { object, id });
  const o = meta.object(object);
  if (!o)
    return (
      <div className="p-6">
        <ErrorNote error={new Error(`This workspace has no object "${object}".`)} />
      </div>
    );
  if (record.error)
    return (
      <div className="p-6">
        <ErrorNote error={record.error} />
      </div>
    );
  if (!record.data) return <Loading />;
  // A new version remounts the form, so it never edits stale values.
  return <RecordView key={`${record.data.id}:${String(record.data.version)}`} record={record.data} />;
}

function RecordView({ record }: { record: RecordJson }): ReactElement {
  const { id: ws, meta, settings } = useWorkspace();
  const navigate = useNavigate();
  const toast = useToast();
  const o = meta.object(record.object);
  const fields = meta.formFields(record.object);
  const form = useRecordForm(fields, record.values);
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sharing, setSharing] = useState(false);
  const flows = meta.flows(record.object);
  const label = o?.props.labelSingular ?? 'Record';
  // Workflows run by hand on this kind of record.
  const runnable = meta
    .workflows()
    .filter((w) => w.props.enabled !== false && w.props.trigger.type === 'manual' && w.props.trigger.object === record.object);
  const startRun = useWrite<{ workflow: string; recordId: string }, { runId: string }>('workflows.start');
  const save = (): void => {
    const values = form.collect();
    if (!values || Object.keys(values).length === 0) return;
    update.mutate(
      { object: record.object, id: record.id, version: record.version, values },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: 'Changes saved' });
        },
      },
    );
  };
  return (
    <>
      <PageHeader
        title={recordTitle(meta, record)}
        icon={Table2}
        context={
          <Link className="hover:text-ink hover:underline" to={`/w/${ws}/o/${record.object}`}>
            {o?.props.labelPlural}
          </Link>
        }
        actions={
          <ActionMenu
            label="More actions"
            trigger={
              <Button variant="ghost" size="icon">
                <MoreHorizontal aria-hidden />
              </Button>
            }
            items={[
              ...runnable.map((w) => ({
                label: `Run: ${w.props.name}`,
                disabled: startRun.isPending,
                onSelect: () => {
                  startRun.mutate(
                    { workflow: w.id, recordId: record.id },
                    {
                      onSuccess: () => {
                        toast({ tone: 'settled', message: `${w.props.name} started` });
                      },
                      onError: (e) => {
                        toast({ tone: 'refused', message: e.message });
                      },
                    },
                  );
                },
              })),
              {
                label: 'Share',
                separated: runnable.length > 0,
                onSelect: () => {
                  setSharing(true);
                },
              },
              {
                label: `Delete ${label.toLowerCase()}`,
                danger: true,
                onSelect: () => {
                  setConfirmDelete(true);
                },
              },
            ]}
          />
        }
      />
      {/* Fields, then status and history on small screens; status and history beside them on wide ones. */}
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <form
          className="relative flex min-w-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-ink">{recordTitle(meta, record)}</h2>
              <p className="mt-1 text-sm text-ink-muted">
                {label}
                {record.updatedAt !== ''
                  ? ` · updated ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: settings.timeZone }).format(new Date(record.updatedAt))}`
                  : ''}
              </p>
            </div>
            <section aria-label="Details" className="rounded-sheet border border-rule bg-surface p-5">
              <RecordFields fields={fields} form={form} properties />
            </section>
            {update.error ? <ErrorNote error={update.error} /> : null}
          </div>
          {form.dirty ? (
            <div className="sticky bottom-0 mt-auto flex items-center justify-end gap-2 border-t border-rule bg-paper/90 px-6 py-3 backdrop-blur">
              <span className="mr-auto text-sm text-ink-muted">Unsaved changes</span>
              <Button type="button" variant="ghost" onClick={form.reset}>
                Discard
              </Button>
              <Button type="submit" disabled={update.isPending}>
                {update.isPending ? 'Saving' : 'Save changes'}
              </Button>
            </div>
          ) : null}
        </form>
        <aside className="flex flex-col gap-8 border-t border-rule px-5 py-6 lg:border-t-0 lg:border-l">
          {flows.map((f) => (
            <FlowPanel key={f.id} flow={f} record={record} />
          ))}
          <History record={record} timeZone={settings.timeZone} />
        </aside>
      </div>
      <SimpleDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete this ${label.toLowerCase()}?`}
        description="It disappears from lists and searches. Its history is kept."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate(
                  { object: record.object, id: record.id, version: record.version },
                  {
                    onSuccess: () => {
                      toast({ tone: 'neutral', message: `${label} deleted` });
                      void navigate(`/w/${ws}/o/${record.object}`);
                    },
                  },
                );
              }}
            >
              Delete {label.toLowerCase()}
            </Button>
          </>
        }
      >
        {remove.error ? (
          <ErrorNote error={remove.error} />
        ) : (
          <p className="text-ink-muted">“{recordTitle(meta, record)}” will be deleted.</p>
        )}
      </SimpleDialog>
      {sharing ? (
        <ShareDialog
          record={record}
          onClose={() => {
            setSharing(false);
          }}
        />
      ) : null}
    </>
  );
}

function FlowPanel({ flow, record }: { flow: FlowInfo; record: RecordJson }): ReactElement {
  const options = useRead<TransitionOption[]>('records.transitions', { object: record.object, id: record.id });
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }, RecordJson>('records.transition');
  const toast = useToast();
  const field = flow.props.field;
  const states = flowOrder(flow);
  const current = record.values[field];
  const moves = (options.data ?? [])
    .filter((m) => m.field === field)
    .map((m) => ({ event: m.event, label: m.label, to: m.to, allowed: m.allowed, reasons: m.reasons }));
  return (
    <Section title={flow.props.name}>
      {options.error ? <ErrorNote error={options.error} /> : null}
      <StatusThread
        label={flow.props.name}
        states={states}
        current={typeof current === 'string' ? current : null}
        moves={moves}
        busy={move.isPending || options.isLoading}
        onMove={(event) => {
          move.mutate(
            { object: record.object, id: record.id, version: record.version, event, field },
            {
              onSuccess: (r) => {
                const to = states.find((s) => s.key === r.values[field])?.label ?? asText(r.values[field]);
                toast({ tone: 'settled', message: `Moved to ${to}` });
              },
              onError: (e) => {
                toast({ tone: 'refused', message: describeError(e) });
              },
            },
          );
        }}
      />
    </Section>
  );
}

function History({ record, timeZone }: { record: RecordJson; timeZone: string }): ReactElement {
  const { meta } = useWorkspace();
  const history = useRead<HistoryEntry[]>('records.history', { object: record.object, id: record.id });
  const members = useRead<{ user: { id: string; displayName: string } }[]>('members.list');
  const fields = meta.allFields(record.object);
  const titles = useRelationTitles(fields);
  const who = (a: HistoryEntry['actor']): string =>
    a.type === 'user'
      ? (members.data?.find((m) => m.user.id === a.id)?.user.displayName ?? 'Someone')
      : a.type === 'agent'
        ? 'An agent'
        : a.type === 'module'
          ? `Module ${a.id}`
          : 'The system';
  const ctx = { timeZone, relationTitle: titles };
  const when = (at: string): string =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(at));
  return (
    <Section title="History">
      {history.error ? <ErrorNote error={history.error} /> : null}
      <ol className="flex flex-col">
        {[...(history.data ?? [])].reverse().map((h, i) => {
          const changed = fields.filter(
            (f) => JSON.stringify(h.before?.[f.props.key] ?? null) !== JSON.stringify(h.after?.[f.props.key] ?? null),
          );
          return (
            <li key={`${h.at}:${String(i)}`} className="border-b border-rule py-2 last:border-b-0">
              <p className="text-sm text-ink-muted">
                <span className="text-ink">{who(h.actor)}</span>{' '}
                {h.action === 'create'
                  ? 'created it'
                  : h.action === 'delete'
                    ? 'deleted it'
                    : h.action === 'transition'
                      ? 'moved it'
                      : 'changed it'}{' '}
                · {when(h.at)}
              </p>
              {h.action !== 'create' && changed.length > 0 ? (
                <ul className="mt-1 text-sm">
                  {changed.map((f) => (
                    <li key={f.id}>
                      <span className="text-ink-muted">{f.props.label}:</span>{' '}
                      {displayValue(f.props, h.before?.[f.props.key], ctx) || 'empty'} →{' '}
                      {displayValue(f.props, h.after?.[f.props.key], ctx) || 'empty'}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

type ShareTarget = { type: 'user'; id: string } | { type: 'role'; key: string };

function ShareDialog({ record, onClose }: { record: RecordJson; onClose: () => void }): ReactElement {
  const shares = useRead<{ target: ShareTarget; level: 'viewer' | 'editor' }[]>('records.shares', { object: record.object, id: record.id });
  const members = useRead<{ user: { id: string; displayName: string; email: string } }[]>('members.list');
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  const share = useWrite<{ object: string; id: string; with: ShareTarget; level: 'viewer' | 'editor' }>('records.share');
  const unshare = useWrite<{ object: string; id: string; with: ShareTarget }>('records.unshare');
  const [target, setTarget] = useState<string>();
  const [level, setLevel] = useState<'viewer' | 'editor'>('viewer');
  const nameOf = (t: ShareTarget): string =>
    t.type === 'user'
      ? (members.data?.find((m) => m.user.id === t.id)?.user.displayName ?? 'A person')
      : `Everyone with the ${roles.data?.find((r) => r.key === t.key)?.label ?? t.key} role`;
  const options = [
    ...(members.data ?? []).map((m) => ({ value: `user:${m.user.id}`, label: `${m.user.displayName} (${m.user.email})` })),
    ...(roles.data ?? []).map((r) => ({ value: `role:${r.key}`, label: `Role: ${r.label}` })),
  ];
  const parse = (v: string): ShareTarget => (v.startsWith('user:') ? { type: 'user', id: v.slice(5) } : { type: 'role', key: v.slice(5) });
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Share"
      description="People and roles you share with can see this record even when their role would not let them."
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <OptionSelect
              aria-label="Person or role"
              value={target}
              onValueChange={setTarget}
              options={options}
              placeholder="Choose a person or role"
            />
          </div>
          <div className="w-32">
            <OptionSelect
              aria-label="Access"
              value={level}
              onValueChange={(v) => {
                setLevel(v === 'editor' ? 'editor' : 'viewer');
              }}
              options={[
                { value: 'viewer', label: 'Can view' },
                { value: 'editor', label: 'Can edit' },
              ]}
            />
          </div>
          <Button
            disabled={target === undefined || share.isPending}
            onClick={() => {
              if (target !== undefined)
                share.mutate(
                  { object: record.object, id: record.id, with: parse(target), level },
                  {
                    onSuccess: () => {
                      setTarget(undefined);
                    },
                  },
                );
            }}
          >
            Share
          </Button>
        </div>
        {share.error ? <ErrorNote error={share.error} /> : null}
        <ul>
          {(shares.data ?? []).map((s) => (
            <li
              key={JSON.stringify(s.target)}
              className="flex items-center justify-between gap-2 border-b border-rule py-2 last:border-b-0"
            >
              <span>{nameOf(s.target)}</span>
              <span className="flex items-center gap-2">
                <StatusBadge tone="thread">{s.level === 'editor' ? 'Can edit' : 'Can view'}</StatusBadge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    unshare.mutate({ object: record.object, id: record.id, with: s.target });
                  }}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
          {shares.data?.length === 0 ? <li className="text-ink-muted">Not shared with anyone directly.</li> : null}
        </ul>
      </div>
    </SimpleDialog>
  );
}
