import type { Blueprint } from '@ew/composer/blueprint';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Spinner,
  Textarea,
  cn,
  Loading,
  RowsSkeleton,
  TextSkeleton,
} from '@ew/ui/components';
import { ArrowLeft, ArrowUp, Bot, History, Plus, Sparkles, Trash2, TriangleAlert, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { ago } from '../../shared/format/dates';
import { openProposal, workOf } from '../setup';

/** One message of a conversation, as `assistant.ask` and `assistant.thread` return it. */
export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly at: string;
  readonly records?: readonly { object: string; id: string; label: string }[];
  readonly table?: { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] };
  readonly proposal?: {
    readonly request: string;
    readonly blueprint: Blueprint;
    readonly matches: unknown;
    readonly modules: readonly { name: string }[];
  };
  readonly action?: {
    readonly id: string;
    readonly command: string;
    readonly title: string;
    readonly text: string;
    readonly destructive: boolean;
    readonly records: readonly { object: string; id: string; label: string }[];
    readonly status: 'waiting' | 'running' | 'done' | 'cancelled' | 'failed' | 'expired';
    readonly expiresAt: string;
    readonly error?: string;
  };
  readonly used?: readonly { command: string; title: string; ok: boolean }[];
}
interface Thread {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly messages: number;
}

/** What the person is looking at, from the address: the object, record or report on screen. */
export function pageOf(pathname: string, base: string): { path: string; object?: string; record?: string; report?: string } {
  const path = pathname.startsWith(base) ? pathname.slice(base.length) || '/' : pathname;
  const record = /^\/o\/([^/]+)\/([0-9a-f-]{36})$/.exec(path);
  if (record) return { path, object: record[1] ?? '', record: record[2] ?? '' };
  const list = /^\/o\/([^/]+)$/.exec(path);
  if (list) return { path, object: list[1] ?? '' };
  const report = /^\/[rd]\/([^/]+)$/.exec(path);
  if (report && !(report[1] ?? '').startsWith('mine:')) return { path, report: `report:${report[1] ?? ''}` };
  return { path };
}

/** "Looked at: Records (2), Count records": how it knew, in one quiet line. */
function usedLine(used: NonNullable<ChatMessage['used']>): string {
  const counts = new Map<string, number>();
  for (const u of used) counts.set(u.title, (counts.get(u.title) ?? 0) + 1);
  return [...counts].map(([t, n]) => (n > 1 ? `${t} (${String(n)})` : t)).join(', ');
}

/**
 * The assistant (spec assistant): a panel on every page to ask about the workspace or ask for a
 * setup change. It reads only, as you; changes arrive as proposals to review in Build with AI.
 */
export function AssistantPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }): ReactElement {
  const { id: ws, can } = useWorkspace();
  const base = `/w/${ws}`;
  const loc = useLocation();
  const navigate = useNavigate();
  const ai = useRead<{ configured: boolean }>('ai.status', {}, { enabled: open });
  const [thread, setThread] = useState<string>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<string>();
  /** What the assistant is doing, or the answer as far as it is written. */
  const [soFar, setSoFar] = useState<{ doing?: string; text?: string }>({});
  const [browsing, setBrowsing] = useState(false);
  const [text, setText] = useState('');
  const ask = useWrite<
    { thread?: string; message: string; page?: ReturnType<typeof pageOf> },
    { thread: string; question: ChatMessage; answer: ChatMessage }
  >('assistant.ask', {
    onPart: ({ text: words, doing }) => {
      if (typeof words === 'string') setSoFar({ text: words });
      else if (typeof doing === 'string') setSoFar({ doing });
    },
  });
  const decide = useWrite<{ thread: string; action: string; decision: 'confirm' | 'cancel' }, { thread: string; messages: ChatMessage[] }>(
    'assistant.confirm',
  );
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, pending, soFar.text]);
  const answerAction = (action: string, decision: 'confirm' | 'cancel'): void => {
    if (thread === undefined) return;
    decide.mutate(
      { thread, action, decision },
      {
        onSuccess: (r) => {
          setMessages(r.messages);
        },
      },
    );
  };

  const send = (): void => {
    const message = text.trim();
    if (message === '' || ask.isPending) return;
    setText('');
    setPending(message);
    setSoFar({});
    ask.mutate(
      { ...(thread !== undefined ? { thread } : {}), message, page: pageOf(loc.pathname, base) },
      {
        onSuccess: (r) => {
          setThread(r.thread);
          setMessages((m) => [...m, r.question, r.answer]);
          setPending(undefined);
        },
        onError: () => {
          setPending(undefined);
          setText(message);
        },
      },
    );
  };
  const fresh = (): void => {
    setThread(undefined);
    setMessages([]);
    setBrowsing(false);
    ask.reset();
  };
  const review = (p: NonNullable<ChatMessage['proposal']>): void => {
    openProposal(ws, p);
    onOpenChange(false);
    void navigate(`${base}/compose`);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-[30rem]">
        <SheetHeader className="flex-row items-center gap-2 space-y-0 border-b border-rule py-3 pl-4 pr-12">
          {browsing ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Back to the conversation"
              onClick={() => {
                setBrowsing(false);
              }}
            >
              <ArrowLeft aria-hidden />
            </Button>
          ) : (
            <span aria-hidden className="grid size-8 place-items-center rounded-[9px] bg-night text-night-accent">
              <Sparkles className="size-4" strokeWidth={2} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-base">Assistant</SheetTitle>
            {browsing ? <p className="text-xs text-ink-muted">Your conversations</p> : null}
            <SheetDescription className="sr-only">Ask about this workspace, or ask for a change to how it is set up.</SheetDescription>
          </div>
          {browsing ? null : (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Your conversations"
                onClick={() => {
                  setBrowsing(true);
                }}
              >
                <History aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="New conversation"
                disabled={messages.length === 0}
                onClick={fresh}
              >
                <Plus aria-hidden />
              </Button>
            </>
          )}
        </SheetHeader>
        {browsing ? (
          <Conversations
            current={thread}
            onOpen={(id, loaded) => {
              setThread(id);
              setMessages(loaded);
              setBrowsing(false);
              ask.reset();
            }}
            onGone={(id) => {
              if (id === thread) fresh();
            }}
          />
        ) : ai.data?.configured === false ? (
          <div className="flex flex-col gap-3 p-5 text-sm text-ink-muted">
            <p className="text-base font-semibold text-ink">AI is not set up in this workspace</p>
            <p>The assistant needs an AI provider and model, with the workspace’s own key.</p>
            {can('manageConnections') ? (
              <Button asChild className="self-start">
                <Link
                  to={`${base}/settings/ai`}
                  onClick={() => {
                    onOpenChange(false);
                  }}
                >
                  Set up AI
                </Link>
              </Button>
            ) : (
              <p>Ask someone who manages connections to set it up.</p>
            )}
          </div>
        ) : (
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4" aria-live="polite">
              {messages.length === 0 && pending === undefined ? (
                <div className="flex flex-col gap-2 py-4">
                  <h2 className="text-lg font-semibold tracking-tight text-ink">Ask about this workspace</h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    It looks things up as you, so it sees what you can see. It changes a record only after you confirm.
                    {can('manageMetadata') ? ' Ask for a change to how the workspace is set up, and it drafts it for you to review.' : ''}
                  </p>
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {['What came in this week?', 'What is waiting on me?', 'Summarise this page'].map((q) => (
                      <li key={q}>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-auto py-1.5 text-left font-normal"
                          onClick={() => {
                            setText(q);
                          }}
                        >
                          {q}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {messages.map((m, i) => (
                <Message
                  key={`${m.at}-${String(i)}`}
                  message={m}
                  base={base}
                  mayBuild={can('manageMetadata')}
                  onPick={() => {
                    onOpenChange(false);
                  }}
                  onReview={review}
                  onAction={answerAction}
                  deciding={decide.isPending}
                />
              ))}
              {pending !== undefined ? (
                <>
                  <Message
                    message={{ role: 'user', text: pending, at: '' }}
                    base={base}
                    mayBuild={false}
                    onPick={() => undefined}
                    onReview={() => undefined}
                    onAction={() => undefined}
                    deciding={false}
                  />
                  {soFar.text !== undefined ? (
                    <Answer>{soFar.text}</Answer>
                  ) : (
                    <Loading label="Looking it up" className="text-sm">
                      <p className="text-ink-muted">{soFar.doing ?? 'Looking it up'}</p>
                      <TextSkeleton className="w-full" />
                      <TextSkeleton className="w-11/12" />
                      <TextSkeleton className="w-2/3" />
                    </Loading>
                  )}
                </>
              ) : null}
              {ask.error ? <ErrorNote error={ask.error} /> : null}
              {decide.error ? <ErrorNote error={decide.error} /> : null}
              <div ref={end} />
            </div>
            <form
              className="border-t border-rule p-3"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <div className="flex items-end gap-2 rounded-xl border border-rule px-3 py-2 focus-within:border-ink/40">
                <Textarea
                  aria-label="Ask the assistant"
                  rows={2}
                  className="min-h-0 flex-1 resize-none border-0 p-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
                  placeholder="Ask a question, or for a change"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <Button type="submit" size="icon" aria-label="Send" disabled={ask.isPending || text.trim() === ''}>
                  <ArrowUp aria-hidden />
                </Button>
              </div>
              {can('manageMetadata') ? (
                <Link
                  to={`${base}/compose`}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink"
                  onClick={() => {
                    onOpenChange(false);
                  }}
                >
                  <Wand2 aria-hidden className="size-3.5" />
                  Bigger change? Open Build with AI
                </Link>
              ) : null}
            </form>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The assistant's side of the conversation: its words, and what comes with them. */
function Answer({ children, more }: { children?: string; more?: ReactNode }): ReactElement {
  return (
    <div className="grid grid-cols-[26px_1fr] items-start gap-2.5">
      <span aria-hidden className="grid size-[26px] place-items-center rounded-[8px] bg-night text-night-accent">
        <Bot className="size-3.5" strokeWidth={2} />
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        {children !== undefined ? <p className="whitespace-pre-line leading-relaxed text-ink">{children}</p> : null}
        {more}
      </div>
    </div>
  );
}

function Message({
  message: m,
  base,
  mayBuild,
  onPick,
  onReview,
  onAction,
  deciding,
}: {
  message: ChatMessage;
  base: string;
  mayBuild: boolean;
  onPick: () => void;
  onReview: (p: NonNullable<ChatMessage['proposal']>) => void;
  onAction: (action: string, decision: 'confirm' | 'cancel') => void;
  deciding: boolean;
}): ReactElement {
  if (m.role === 'user')
    return (
      <div className="flex justify-end">
        <p className="max-w-[86%] whitespace-pre-line rounded-[14px_14px_4px_14px] bg-ground px-3.5 py-2 leading-relaxed text-ink">
          {m.text}
        </p>
      </div>
    );
  return (
    <Answer
      {...(m.action ? {} : { children: m.text })}
      more={
        <>
          {m.action ? <ActionCard action={m.action} base={base} onPick={onPick} onAction={onAction} deciding={deciding} /> : null}
          {m.table ? (
            <div className="overflow-x-auto rounded-lg border border-rule">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-ground/60 text-left text-xs text-ink-muted">
                    {m.table.columns.map((c) => (
                      <th key={c} scope="col" className="px-2.5 py-1.5 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.table.rows.map((r, i) => (
                    <tr key={i} className="border-t border-rule">
                      {r.map((cell, j) => (
                        <td key={j} className="px-2.5 py-1.5 text-ink">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {m.records && m.records.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {m.records.map((r) => (
                <Link
                  key={r.id}
                  to={`${base}/o/${r.object}/${r.id}`}
                  onClick={onPick}
                  className="inline-flex h-7 max-w-full items-center truncate rounded-md border border-rule px-2.5 text-[12.5px] font-medium text-ink hover:bg-sunken"
                >
                  {r.label}
                </Link>
              ))}
            </div>
          ) : null}
          {m.proposal ? (
            <div className="flex flex-col gap-2 rounded-xl border border-rule bg-sunken/40 p-3">
              <span className="text-xs font-medium text-ink-muted">Proposed change</span>
              <p className="text-sm text-ink">{m.proposal.request}</p>
              <ul className="flex flex-wrap gap-1.5">
                {[...m.proposal.blueprint.objects, ...workOf(m.proposal.blueprint)].map((o) => (
                  <li key={o.name} className="rounded-md border border-rule bg-paper px-2 py-0.5 text-xs text-ink">
                    {o.name}
                  </li>
                ))}
                {m.proposal.modules.map((x) => (
                  <li key={x.name} className="rounded-md border border-rule bg-paper px-2 py-0.5 text-xs text-ink-muted">
                    Module: {x.name}
                  </li>
                ))}
              </ul>
              {mayBuild ? (
                <Button
                  size="sm"
                  className="self-start"
                  onClick={() => {
                    if (m.proposal) onReview(m.proposal);
                  }}
                >
                  Review in Build with AI
                </Button>
              ) : null}
            </div>
          ) : null}
          {m.used && m.used.length > 0 ? <p className="text-xs text-ink-faint">Looked at: {usedLine(m.used)}</p> : null}
        </>
      }
    />
  );
}

/** Earlier conversations: open one to continue it, or delete it. */
function Conversations({
  current,
  onOpen,
  onGone,
}: {
  current: string | undefined;
  onOpen: (id: string, messages: ChatMessage[]) => void;
  onGone: (id: string) => void;
}): ReactElement {
  const threads = useRead<Thread[]>('assistant.threads');
  const forget = useWrite<{ id: string }>('assistant.forget');
  const [opening, setOpening] = useState<string>();
  const { api } = useSession();
  const { id: ws } = useWorkspace();
  const [error, setError] = useState<unknown>();
  const list = threads.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {threads.error ? (
        <div className="p-4">
          <ErrorNote error={threads.error} />
        </div>
      ) : null}
      {error !== undefined ? (
        <div className="p-4">
          <ErrorNote error={error} />
        </div>
      ) : null}
      {threads.isLoading ? (
        <Loading label="Loading conversations" className="divide-y divide-rule">
          <RowsSkeleton rows={5} className="px-4 py-3" />
        </Loading>
      ) : null}
      {threads.data && list.length === 0 ? <p className="p-5 text-sm text-ink-muted">No conversations yet.</p> : null}
      <ul className="divide-y divide-rule">
        {list.map((t) => (
          <li key={t.id} className={cn('flex items-center gap-2 px-4 py-3', t.id === current && 'bg-sunken/50')}>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              disabled={opening !== undefined}
              onClick={() => {
                setOpening(t.id);
                setError(undefined);
                api
                  .command<{ messages: ChatMessage[] }>(ws, 'assistant.thread', { id: t.id })
                  .then((r) => {
                    onOpen(t.id, r.messages);
                  })
                  .catch(setError)
                  .finally(() => {
                    setOpening(undefined);
                  });
              }}
            >
              <span className="block truncate font-medium text-ink">{t.title}</span>
              <span className="block text-xs text-ink-muted">
                {ago(t.updatedAt)}, {t.messages} message{t.messages === 1 ? '' : 's'}
              </span>
            </button>
            {opening === t.id ? <Spinner /> : null}
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-ink-muted"
              aria-label={`Delete ${t.title}`}
              disabled={forget.isPending}
              onClick={() => {
                forget.mutate(
                  { id: t.id },
                  {
                    onSuccess: () => {
                      onGone(t.id);
                    },
                  },
                );
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STATUS_TEXT: Record<NonNullable<ChatMessage['action']>['status'], string> = {
  waiting: '',
  running: 'Running',
  done: 'Done',
  cancelled: 'Cancelled',
  failed: 'Did not work',
  expired: 'Waited too long; nothing was changed',
};

/**
 * A change the assistant proposed (spec assistant section 2). Nothing runs until the person
 * confirms here; a destructive one names every record and says it may not be undone.
 */
function ActionCard({
  action: a,
  base,
  onPick,
  onAction,
  deciding,
}: {
  action: NonNullable<ChatMessage['action']>;
  base: string;
  onPick: () => void;
  onAction: (action: string, decision: 'confirm' | 'cancel') => void;
  deciding: boolean;
}): ReactElement {
  const waiting = a.status === 'waiting';
  return (
    <section
      aria-label={a.destructive ? 'Confirm a change that deletes or takes away' : 'Confirm a change'}
      className={cn(
        'flex flex-col gap-2.5 rounded-xl border p-3',
        a.destructive ? 'border-refused/30 bg-refused-soft/40' : 'border-rule bg-sunken/40',
      )}
    >
      <span className={cn('flex items-center gap-1.5 text-xs font-medium', a.destructive ? 'text-refused' : 'text-ink-muted')}>
        {a.destructive ? <TriangleAlert aria-hidden className="size-3.5" /> : null}
        {waiting ? (a.destructive ? 'Confirm: this deletes or takes away' : 'Confirm this change') : a.title}
      </span>
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{a.text}</p>
      {a.records.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {a.records.map((r) => (
            <li key={r.id}>
              <Link
                to={`${base}/o/${r.object}/${r.id}`}
                onClick={onPick}
                className="text-sm font-medium text-ink underline underline-offset-2"
              >
                {r.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {waiting ? (
        <>
          {a.destructive ? <p className="text-xs text-refused">It may not be possible to undo this.</p> : null}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={a.destructive ? 'destructive' : 'default'}
              disabled={deciding}
              onClick={() => {
                onAction(a.id, 'confirm');
              }}
            >
              {a.destructive ? `Yes, ${a.title.toLowerCase()}` : 'Confirm'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={deciding}
              onClick={() => {
                onAction(a.id, 'cancel');
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <p className={cn('text-xs', a.status === 'failed' ? 'text-refused' : 'text-ink-muted')}>
          {STATUS_TEXT[a.status]}
          {a.error !== undefined ? `: ${a.error}` : ''}
        </p>
      )}
    </section>
  );
}
