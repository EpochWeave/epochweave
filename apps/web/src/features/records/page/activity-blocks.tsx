import { Link } from 'react-router';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { Button, cn, Loading, Textarea, useToast } from '@ew/ui/components';
import { formatMoment } from '../../../shared/format/dates';
import { ArrowRight, CircleDot, MessageSquare, Sparkles } from 'lucide-react';
import { asText, displayValue, type RecordJson } from '../../../shared/format/values';
import { describeError } from '../../../shared/api/client';
import { useWho } from './stage';
import { BlockFrame } from './block-frame';
import { BLOCK_LABEL } from '../../../shared/metadata/layout';
import { type ReactElement, useState } from 'react';
import { useRelationTitles } from '../views/relation-titles';
import { MessagesLoading, RunsLoading, TimelineLoading } from './block-loading';
import { RecordAvatar } from '../../../shared/ui/option-mark';
import type { LayoutElement } from '@ew/shared/contracts';
import type { Page } from './blocks';

/** Messages of a work item, oldest first, with a box to add one. */
export function Conversation({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
  const { meta, settings, access } = useWorkspace();
  const kid =
    element.object !== undefined
      ? meta.children(record.object).find((k) => k.object.props.key === element.object)
      : meta.children(record.object).find((k) => meta.fields(k.object.props.key).some((f) => f.props.type === 'longText'));
  const text = kid ? meta.fields(kid.object.props.key).find((f) => f.props.type === 'longText') : undefined;
  const list = useRead<Page>(
    'records.list',
    { object: kid?.object.props.key ?? '', filter: [{ field: kid?.via.props.key ?? '', op: 'eq', value: record.id }], limit: 500 },
    { enabled: kid !== undefined },
  );
  const who = useWho();
  const send = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const [draft, setDraft] = useState('');
  const toast = useToast();
  if (!kid || !text) return null;
  const messages = [...(list.data?.records ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  const submit = (): void => {
    if (draft.trim() === '') return;
    send.mutate(
      { object: kid.object.props.key, values: { [kid.via.props.key]: record.id, [text.props.key]: draft.trim() } },
      {
        onSuccess: () => {
          setDraft('');
        },
        onError: (e) => {
          toast({ tone: 'refused', message: describeError(e) });
        },
      },
    );
  };
  return (
    <BlockFrame title={element.label ?? BLOCK_LABEL.conversation}>
      {list.isLoading ? (
        <Loading label="Loading messages">
          <MessagesLoading />
        </Loading>
      ) : null}
      <ol className="flex flex-col gap-4">
        {messages.length === 0 && !list.isLoading ? (
          <li className="flex items-center gap-2 rounded-xl border border-dashed border-rule px-4 py-4 text-sm text-ink-muted">
            <MessageSquare aria-hidden className="size-4" />
            No messages yet.
          </li>
        ) : null}
        {messages.map((m) => {
          const name = who(m.createdBy);
          return (
            <li key={m.id} className="flex gap-3">
              <RecordAvatar name={name} kind="person" size="md" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink-muted">
                  <span className="font-semibold text-ink">{name}</span> · {when(m.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-line rounded-xl rounded-tl-sm bg-sunken px-3.5 py-2.5 text-ink">
                  {asText(m.values[text.props.key])}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {access.canCreate.includes(kid.object.props.key) ? (
        <form
          className="mt-2 flex flex-col gap-2 rounded-xl border border-rule p-2 focus-within:border-thread"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Textarea
            aria-label="Write a message"
            placeholder="Write a message"
            value={draft}
            rows={2}
            className="border-0 shadow-none focus-visible:ring-0"
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex items-center justify-between">
            <span className="px-1 text-xs text-ink-faint">Ctrl Enter sends</span>
            <Button type="submit" size="sm" disabled={send.isPending || draft.trim() === ''}>
              Send
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </form>
      ) : null}
    </BlockFrame>
  );
}

interface HistoryEntry {
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly action: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

/** Who changed the record, when, and what changed; stage moves stand out. */
export function Timeline({ record, limit }: { record: RecordJson; limit?: number }): ReactElement {
  const { meta, settings } = useWorkspace();
  const history = useRead<HistoryEntry[]>('records.history', { object: record.object, id: record.id, v: record.version });
  const fields = meta.allFields(record.object);
  const titles = useRelationTitles(
    fields,
    (history.data ?? []).flatMap((h) => [h.before ?? {}, h.after ?? {}]),
  );
  const who = useWho();
  const ctx = { timeZone: settings.timeZone, relationTitle: titles };
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  const all = [...(history.data ?? [])].reverse();
  const entries = limit !== undefined ? all.slice(0, limit) : all;
  const status = new Set(fields.filter((f) => f.props.type === 'status').map((f) => f.props.key));
  return (
    <BlockFrame title={BLOCK_LABEL.timeline}>
      {history.isLoading ? (
        <Loading label="Loading the history">
          <TimelineLoading {...(limit !== undefined ? { entries: limit } : {})} />
        </Loading>
      ) : null}
      <ol className="flex flex-col">
        {entries.map((h, i) => {
          const changed = fields.filter(
            (f) => JSON.stringify(h.before?.[f.props.key] ?? null) !== JSON.stringify(h.after?.[f.props.key] ?? null),
          );
          const moved = changed.find((f) => status.has(f.props.key));
          return (
            <li key={`${h.at}:${String(i)}`} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0">
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 grid size-7 place-items-center rounded-full',
                  moved
                    ? 'bg-attention-soft text-attention'
                    : h.action === 'create'
                      ? 'bg-settled-soft text-settled'
                      : 'bg-sunken text-ink-muted',
                )}
              >
                {moved ? (
                  <ArrowRight className="size-3.5" />
                ) : h.action === 'create' ? (
                  <Sparkles className="size-3.5" />
                ) : (
                  <CircleDot className="size-3.5" />
                )}
              </span>
              <div className="min-w-0 text-sm">
                <p className="text-ink">
                  <span className="font-semibold">{who(h.actor)}</span>{' '}
                  {h.action === 'create'
                    ? 'created it'
                    : h.action === 'delete'
                      ? 'deleted it'
                      : moved
                        ? `moved it to ${displayValue(moved.props, h.after?.[moved.props.key], ctx)}`
                        : 'changed it'}
                </p>
                <p className="text-xs text-ink-muted">{when(h.at)}</p>
                {h.action !== 'create' && !moved && changed.length > 0 ? (
                  <ul className="mt-1 text-ink-muted">
                    {changed.slice(0, 4).map((f) => (
                      <li key={f.id} className="truncate">
                        {f.props.label}: {displayValue(f.props, h.before?.[f.props.key], ctx) || 'empty'} →{' '}
                        <span className="text-ink">{displayValue(f.props, h.after?.[f.props.key], ctx) || 'empty'}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
        {entries.length === 0 && !history.isLoading ? <li className="text-sm text-ink-muted">Nothing yet.</li> : null}
      </ol>
    </BlockFrame>
  );
}

const RUN_TONE = {
  running: 'bg-dot-attention',
  waiting: 'bg-attention',
  completed: 'bg-settled',
  failed: 'bg-refused',
  cancelled: 'bg-ink-faint',
} as const;

export function Runs({ record }: { record: RecordJson }): ReactElement {
  const { id: ws, settings } = useWorkspace();
  const runs = useRead<
    {
      id: string;
      workflow: string;
      name?: string;
      status: keyof typeof RUN_TONE;
      startedAt: string;
      trigger: { record?: { id?: unknown } | null };
    }[]
  >('workflows.runs', { limit: 200 });
  const mine = (runs.data ?? []).filter((r) => r.trigger.record?.id === record.id).slice(0, 10);
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  return (
    <BlockFrame
      title={BLOCK_LABEL.runs}
      action={
        <Link to={`/w/${ws}/workflows/runs`} className="text-sm text-thread hover:underline">
          All runs
        </Link>
      }
    >
      {runs.isLoading ? (
        <Loading label="Loading workflow runs">
          <RunsLoading />
        </Loading>
      ) : mine.length === 0 ? (
        <p className="text-sm text-ink-muted">No workflow has run on this record.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {mine.map((r) => (
            <li key={r.id} className="flex items-center gap-2.5">
              <span aria-hidden className={cn('size-2 rounded-full', RUN_TONE[r.status])} />
              <span className="flex-1 truncate text-ink">{r.name ?? r.workflow}</span>
              <span className="text-xs text-ink-muted">{r.status}</span>
              <span className="ew-figures text-xs text-ink-faint">{when(r.startedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </BlockFrame>
  );
}
