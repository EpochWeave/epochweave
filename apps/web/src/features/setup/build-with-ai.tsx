import type { Blueprint, BlueprintObject } from '@ew/composer/blueprint';
import { Button, Checkbox, EmptyState, SimpleDialog, Spinner, Textarea, cn, useToast, Loading, RowsSkeleton } from '@ew/ui/components';
import { ArrowLeft, ArrowUp, Bot, CircleAlert, CircleCheck, Eye, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { describeError } from '../../shared/api/client';
import { ErrorNote, PageTitle } from '../../shared/ui/page';
import { StudioLoading } from '../../shared/ui/page-loading';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import type { Match } from './domain/blueprint-words';
import { changesSaid, chosenBlueprint, draftSaid, WORK_GROUPS, workKept, workKey, workOf, type Unticked, type Work } from './domain/draft';
import { CatalogBrowser, installOrder, useOffer } from './catalog';
import { IconByName } from '../../shared/ui/icons';
import { objectIcon } from '../../shared/ui/own-icon';
import { AskedDetail, DetailLoading, ModuleDetail, ObjectDetail, WorkDetail } from './details';
import { SetupBar } from './setup-page';

interface Question {
  readonly id: string;
  readonly question: string;
  readonly why: string;
  readonly suggestedAnswer: string;
}
/** A catalog module that covers some of the blueprint's records (`composer.suggestModules`). */
interface Suggestion {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly summary?: string;
  readonly covers: readonly { name: string; object: string; label: string }[];
  readonly requires: readonly string[];
}
interface Preview {
  readonly problems: readonly string[];
  readonly results: readonly { name: string; ok: boolean; origin: string }[];
  readonly notices: readonly string[];
  readonly passed: boolean;
  readonly metadataVersion: number;
  readonly changeSet: { ops: { op: string; entry?: { id: string; type: string } }[] };
}
interface Message {
  readonly from: 'me' | 'assistant';
  readonly text: string;
  /** Records the message is about, offered as buttons that show them. */
  readonly refs?: readonly string[];
}
type Selected = { kind: 'asked' } | { kind: 'object'; name: string } | { kind: 'module'; key: string } | { kind: 'work'; work: Work };

/** Everything the studio holds, kept on this device so a reload or a break loses nothing. */
interface Studio {
  phase: 'describe' | 'questions' | 'draft';
  description: string;
  questions: Question[];
  answers: Record<string, string>;
  messages: Message[];
  blueprint?: Blueprint;
  matches: Match[];
  suggestions: Suggestion[];
  /** Modules added from the catalog after the assistant suggested a setup. */
  extra: string[];
  off: Unticked;
  drafts: number;
  selected?: Selected;
}

const EMPTY: Studio = {
  phase: 'describe',
  description: '',
  questions: [],
  answers: {},
  messages: [],
  matches: [],
  suggestions: [],
  extra: [],
  off: { objects: [], rules: [], modules: [], work: [] },
  drafts: 0,
};
/** The names a message points to, each a button that shows it. */
const refsOf = (bp: Blueprint): string[] => [
  ...bp.objects.map((o) => o.name).slice(0, 4),
  ...workOf(bp)
    .map((w) => w.name)
    .slice(0, 4),
];
/** What a name of the draft is, to show it in full. */
const selectedBy = (bp: Blueprint | undefined, name: string): Selected => {
  const work = bp && !bp.objects.some((o) => o.name === name) ? workOf(bp).find((w) => w.name === name) : undefined;
  return work ? { kind: 'work', work } : { kind: 'object', name };
};
const firstOf = (bp: Blueprint): Selected | undefined => {
  if ((bp.requirements ?? []).length > 0) return { kind: 'asked' };
  const [name] = refsOf(bp);
  return name === undefined ? undefined : selectedBy(bp, name);
};
/** The part of the draft that a name such as "Hire.Late charge" or "Paid before collection" belongs to, when it has a page. */
function partNamed(bp: Blueprint, name: string): Selected | undefined {
  const [owner = name] = name.split('.');
  const object = bp.objects.find(
    (o) =>
      o.name === owner ||
      o.plural === owner ||
      [...o.fields, ...(o.rules ?? []), ...(o.statusFlow?.moves ?? [])].some((x) => x.name === name),
  );
  if (object) return { kind: 'object', name: object.name };
  const work = workOf(bp).find((w) => w.name === name);
  return work && { kind: 'work', work };
}
/** Where the studio is used: onboarding's last step, or Build with AI afterwards. Each keeps its own draft. */
export type StudioUse = 'onboarding' | 'build';
const key = (ws: string, use: StudioUse): string => (use === 'onboarding' ? `ew.setup.assistant.${ws}` : `ew.build.assistant.${ws}`);
function load(ws: string, use: StudioUse): Studio {
  try {
    const raw = localStorage.getItem(key(ws, use));
    if (!raw) return EMPTY;
    const kept = JSON.parse(raw) as Partial<Studio>;
    return { ...EMPTY, ...kept, off: { ...EMPTY.off, ...kept.off } };
  } catch {
    return EMPTY;
  }
}
function keep(ws: string, use: StudioUse, s: Studio): void {
  try {
    localStorage.setItem(key(ws, use), JSON.stringify(s));
  } catch {
    // Without storage the studio lasts as long as the page.
  }
}

/**
 * The assistant studio (design "Onboarding: the assistant drafts the setup"): a tall chat, the
 * suggested setup to tick, and the selected record or module in full. Nothing is added until Apply.
 */
export function Assistant({ onBack }: { onBack: () => void }): ReactElement {
  return <StudioScreen use="onboarding" onBack={onBack} />;
}

/**
 * A proposal from the assistant panel, opened in Build with AI: the studio starts on its draft, as
 * if it had just been asked for there.
 */
export function openProposal(ws: string, p: { request: string; blueprint: unknown; matches: unknown; modules: unknown }): void {
  const blueprint = p.blueprint as Blueprint;
  keep(ws, 'build', {
    ...EMPTY,
    phase: 'draft',
    description: p.request,
    blueprint,
    matches: Array.isArray(p.matches) ? (p.matches as Match[]) : [],
    suggestions: Array.isArray(p.modules) ? (p.modules as Suggestion[]) : [],
    drafts: 1,
    ...(firstOf(blueprint) ? { selected: firstOf(blueprint) } : {}),
    messages: [
      { from: 'me', text: p.request },
      {
        from: 'assistant',
        text: 'Here is the change from your conversation. Select anything to see it in full, or tell me what to change.',
        refs: refsOf(blueprint),
      },
    ],
  });
}

/** Build with AI: the same studio as onboarding, on the workspace as it is now. */
export function BuildWithAi(): ReactElement {
  return <StudioScreen use="build" />;
}

function StudioScreen({ use, onBack }: { use: StudioUse; onBack?: () => void }): ReactElement {
  const { id: ws, can } = useWorkspace();
  const ai = useRead<{ configured: boolean }>('ai.status');
  if (!can('manageMetadata'))
    return (
      <div className="flex flex-col gap-4 p-6">
        <PageTitle>Build with AI</PageTitle>
        <EmptyState title="Changing the setup needs someone who manages the workspace">
          You can still ask the assistant about anything in the workspace.
        </EmptyState>
      </div>
    );
  if (ai.data?.configured === false)
    return (
      <div className="flex flex-col gap-4 p-6">
        <PageTitle>Build with AI</PageTitle>
        <EmptyState
          title="AI is not set up in this workspace"
          action={
            can('manageConnections') ? (
              <Button asChild>
                <Link to={`/w/${ws}/settings/ai`}>Set up AI</Link>
              </Button>
            ) : undefined
          }
        >
          {can('manageConnections')
            ? 'Choose a provider and model, with your own key.'
            : 'Ask someone who manages connections to set it up.'}
        </EmptyState>
      </div>
    );
  // Whether there is an AI to talk to decides what this page is.
  if (ai.isLoading && use === 'build') return <StudioLoading />;
  return <Studio use={use} {...(onBack ? { onBack } : {})} />;
}

function Studio({ use, onBack }: { use: StudioUse; onBack?: () => void }): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const [s, setState] = useState<Studio>(() => load(ws, use));
  const set = (next: Studio): void => {
    setState(next);
    keep(ws, use, next);
  };
  const interview = useWrite<{ description: string }, { summary: string; questions: Question[] }>('composer.interview');
  /** What the assistant is at, while a draft is written. */
  const [doing, setDoing] = useState<string>();
  const onPart = (part: Record<string, unknown>): void => {
    if (typeof part['doing'] === 'string') setDoing(part['doing']);
  };
  const draft = useWrite<
    { description: string; answers: { question: string; answer: string }[] },
    { blueprint: Blueprint; matches: Match[] }
  >('composer.draft', { onPart });
  const revise = useWrite<{ blueprint: Blueprint; request: string }, { blueprint: Blueprint; matches: Match[] }>('composer.revise', {
    onPart,
  });
  const suggest = useWrite<{ blueprint: Blueprint }, { modules: Suggestion[] }>('composer.suggestModules');
  const apply = useWrite<
    { blueprint: Blueprint; modules: string[]; expectedVersion: number; acceptFailedScenarios?: boolean },
    { version: number; title: string }
  >('composer.apply');
  const confirm = useWrite<{ step: 'work' }>('setup.confirm');
  const navigate = useNavigate();
  const toast = useToast();
  const { offer } = useOffer();
  const [catalog, setCatalog] = useState(false);
  const busy = interview.isPending || draft.isPending || revise.isPending || suggest.isPending;
  const thinking = interview.isPending
    ? 'Reading what you wrote'
    : draft.isPending
      ? (doing ?? 'Drafting your setup')
      : revise.isPending
        ? (doing ?? 'Making the change')
        : suggest.isPending
          ? 'Matching modules'
          : undefined;
  const error = interview.error ?? draft.error ?? revise.error ?? suggest.error;

  const installed = useMemo(() => new Set(meta.resolved.modules.map((m) => m.key)), [meta]);
  const moduleKeys = [...s.suggestions.map((m) => m.key), ...s.extra].filter((k) => !s.off.modules.includes(k));
  const modules = installOrder(moduleKeys, offer, installed).map((m) => m.key);
  const effective = s.blueprint ? chosenBlueprint(s.blueprint, s.off) : undefined;
  const preview = useRead<Preview>(
    'composer.preview',
    { blueprint: effective, modules },
    { enabled: s.phase === 'draft' && effective !== undefined && hasContent(effective), keepPrevious: true },
  );

  /** After a draft or a change: which catalog modules fit, then the assistant says what it did. */
  const landed = (bp: Blueprint, matches: Match[], said: string, from: Studio): void => {
    suggest.mutate(
      { blueprint: bp },
      {
        onSuccess: (r) => {
          // Only modules that newly fit are worth saying again.
          const fresh = r.modules.filter((m) => !from.suggestions.some((x) => x.key === m.key));
          // A module that shares only a few records with the draft, such as customers, is offered and not chosen.
          const most = fresh.filter((m) => m.covers.length * 2 >= bp.objects.length);
          const few = fresh.filter((m) => !most.includes(m));
          const sharedMost =
            most.length > 0
              ? ` ${named(most)} cover${most.length === 1 ? 's' : ''} most of it, so I added ${most.length === 1 ? 'it' : 'them'}.`
              : '';
          const sharedFew =
            few.length > 0
              ? ` ${named(few)} ${few.length === 1 ? 'has' : 'have'} some of these records too: tick ${few.length === 1 ? 'it' : 'them'} to build on ${few.length === 1 ? 'it' : 'them'}.`
              : '';
          const fits = sharedMost + sharedFew;
          set({
            ...from,
            phase: 'draft',
            blueprint: bp,
            matches,
            suggestions: r.modules,
            off: { ...from.off, modules: [...from.off.modules, ...few.map((m) => m.key)] },
            drafts: from.drafts + 1,
            selected: from.selected ?? firstOf(bp),
            messages: [
              ...from.messages,
              {
                from: 'assistant',
                text: `${said}${fits}${from.drafts === 0 ? ' Select anything in the setup to see it in full, or tell me what to change.' : ''}`,
                refs: refsOf(bp),
              },
            ],
          });
        },
      },
    );
  };

  const start = (text: string): void => {
    const next: Studio = { ...s, description: text, messages: [...s.messages, { from: 'me', text }] };
    set(next);
    interview.mutate(
      { description: text },
      {
        onSuccess: (r) => {
          if (r.questions.length === 0) {
            writeDraft({ ...next, questions: [], answers: {} });
            return;
          }
          set({
            ...next,
            phase: 'questions',
            questions: r.questions,
            answers: Object.fromEntries(r.questions.map((q) => [q.id, q.suggestedAnswer])),
            messages: [
              ...next.messages,
              {
                from: 'assistant',
                text: `Thanks. ${String(r.questions.length)} quick question${r.questions.length === 1 ? '' : 's'} so the draft fits. Change any answer, then draft.`,
              },
            ],
          });
        },
      },
    );
  };
  const writeDraft = (from: Studio): void => {
    const answers = from.questions.map((q) => ({ question: q.question, answer: from.answers[q.id] ?? q.suggestedAnswer }));
    const said = answers.map((a) => a.answer).filter((a) => a.trim() !== '');
    const withAnswers: Studio = said.length > 0 ? { ...from, messages: [...from.messages, { from: 'me', text: said.join(' ') }] } : from;
    set(withAnswers);
    setDoing(undefined);
    draft.mutate(
      { description: from.description, answers },
      {
        onSuccess: (r) => {
          landed(r.blueprint, r.matches, `Here’s a first draft: ${draftSaid(r.blueprint)}.`, withAnswers);
        },
      },
    );
  };
  const ask = (text: string): void => {
    if (!s.blueprint) return;
    const before = s.blueprint;
    const next: Studio = { ...s, messages: [...s.messages, { from: 'me', text }] };
    set(next);
    setDoing(undefined);
    revise.mutate(
      { blueprint: before, request: text },
      {
        onSuccess: (r) => {
          landed(r.blueprint, r.matches, changesSaid(before, r.blueprint), next);
        },
      },
    );
  };
  // After building, open the first record list the change made (or changed).
  const firstNew = preview.data?.changeSet.ops.find((o) => o.entry?.type === 'object')?.entry?.id.replace(/^object:/, '');
  const finish = (accept: boolean): void => {
    if (!effective || !preview.data) return;
    apply.mutate(
      { blueprint: effective, modules, expectedVersion: preview.data.metadataVersion, ...(accept ? { acceptFailedScenarios: true } : {}) },
      {
        onSuccess: () => {
          const done = (): void => {
            set(EMPTY);
            toast({ tone: 'settled', message: use === 'onboarding' ? 'Your setup is in place' : 'Your change is in place' });
            void navigate(
              use === 'onboarding' ? `/w/${ws}` : firstNew !== undefined ? `/w/${ws}/o/${firstNew}` : `/w/${ws}/settings/objects`,
            );
          };
          if (use === 'onboarding') confirm.mutate({ step: 'work' }, { onSuccess: done });
          else done();
        },
      },
    );
  };

  const panes = useRef<HTMLDivElement>(null);
  /** On a phone the panes are under each other, and what was chosen is further down. */
  const show = (selected: Selected): void => {
    set({ ...s, selected });
    if (window.matchMedia('(max-width: 1023px)').matches)
      requestAnimationFrame(() => panes.current?.lastElementChild?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const toggle = (list: keyof Studio['off'], value: string, on: boolean): void => {
    const now = s.off[list].filter((x) => x !== value);
    set({ ...s, off: { ...s.off, [list]: on ? now : [...now, value] } });
  };
  const selectedObject =
    s.selected?.kind === 'object' ? s.blueprint?.objects.find((o) => o.name === (s.selected as { name: string }).name) : undefined;
  const selectedModule = s.selected?.kind === 'module' ? s.selected.key : undefined;
  const p = preview.data;
  const asked = s.blueprint?.requirements ?? [];
  const failedScenarios = p ? p.results.filter((r) => !r.ok) : [];
  const ready = p !== undefined && p.problems.length === 0;
  const holds = (bp: Blueprint): number =>
    bp.objects.length + bp.objects.reduce((n, o) => n + (o.rules ?? []).length, 0) + workOf(bp).length;
  const counts =
    s.blueprint && effective
      ? { on: moduleKeys.length + holds(effective), all: s.suggestions.length + s.extra.length + holds(s.blueprint) }
      : undefined;
  const work = s.blueprint ? workOf(s.blueprint) : [];
  const selectedWork =
    s.selected?.kind === 'work' ? work.find((w) => s.selected?.kind === 'work' && workKey(w) === workKey(s.selected.work)) : undefined;
  /** Work about a record that was left out goes with it. */
  const possible = new Set(s.blueprint ? workOf(workKept(s.blueprint, { ...s.off, work: [] })).map(workKey) : []);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      {use === 'onboarding' ? (
        <SetupBar subtitle="Step 4 of 4, what you do" />
      ) : (
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 pb-2.5 pt-4">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Build with AI</h1>
          <p className="text-sm text-ink-muted">
            Describe a change to how the workspace is set up. You see and test it before anything is added.
          </p>
        </header>
      )}
      <div
        ref={panes}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-3 max-lg:*:shrink-0 max-lg:*:basis-auto lg:flex-row lg:overflow-hidden"
      >
        <Chat
          use={use}
          studio={s}
          thinking={thinking}
          error={error}
          busy={busy}
          onStart={start}
          onAnswers={(answers) => {
            set({ ...s, answers });
          }}
          onDraft={() => {
            writeDraft(s);
          }}
          onAsk={ask}
          onShow={(name) => {
            show(selectedBy(s.blueprint, name));
          }}
          onRestart={() => {
            set(EMPTY);
          }}
        />
        {s.blueprint ? (
          <>
            <nav
              aria-label="Suggested setup"
              className="flex min-h-0 min-w-56 flex-col rounded-2xl bg-paper shadow-sheet lg:w-[17rem] lg:shrink-0"
            >
              <div className="border-b border-rule px-4 py-3.5">
                <b className="font-semibold text-ink">Suggested setup</b>
                <span className="block text-[12.5px] text-ink-muted">Untick what you don’t want</span>
              </div>
              <div className="flex-1 overflow-auto px-1.5 py-1">
                {asked.length > 0 ? (
                  <button
                    type="button"
                    aria-current={s.selected?.kind === 'asked' ? 'true' : undefined}
                    onClick={() => {
                      show({ kind: 'asked' });
                    }}
                    className={cn(
                      'mt-1 flex w-full items-baseline justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-sm',
                      s.selected?.kind === 'asked' ? 'bg-ground font-semibold text-ink' : 'text-ink hover:bg-ground/60',
                    )}
                  >
                    What you asked for
                    <span className="text-xs font-normal text-ink-muted">
                      {asked.filter((r) => r.missing === undefined).length} of {asked.length}
                    </span>
                  </button>
                ) : null}
                {s.suggestions.length + s.extra.length > 0 ? (
                  <Group title="Modules">
                    {[
                      ...s.suggestions.map((m) => ({ key: m.key, name: m.name, extra: false })),
                      ...s.extra.map((k) => ({ key: k, name: offer.find((o) => o.key === k)?.name ?? k, extra: true })),
                    ].map((m) => (
                      <Item
                        key={m.key}
                        label={m.name}
                        on={!s.off.modules.includes(m.key)}
                        tag={m.extra ? 'Added' : undefined}
                        selected={selectedModule === m.key}
                        onToggle={(on) => {
                          toggle('modules', m.key, on);
                        }}
                        onSelect={() => {
                          show({ kind: 'module', key: m.key });
                        }}
                      />
                    ))}
                  </Group>
                ) : null}
                {s.blueprint.objects.length > 0 ? (
                  <Group title="Records">
                    {s.blueprint.objects.map((o) => (
                      <Item
                        key={o.name}
                        label={o.name}
                        icon={objectIcon({ icon: o.icon, labelSingular: o.name })}
                        on={!s.off.objects.includes(o.name)}
                        tag={tagFor(o, s, modules, meta)}
                        selected={selectedObject?.name === o.name}
                        onToggle={(on) => {
                          toggle('objects', o.name, on);
                        }}
                        onSelect={() => {
                          show({ kind: 'object', name: o.name });
                        }}
                      />
                    ))}
                  </Group>
                ) : null}
                {s.blueprint.objects.some((o) => (o.rules ?? []).length > 0) ? (
                  <Group title="Rules">
                    {s.blueprint.objects.flatMap((o) =>
                      (o.rules ?? []).map((r) => (
                        <Item
                          key={`${o.name}/${r.name}`}
                          label={r.name}
                          on={!s.off.rules.includes(`${o.name}/${r.name}`) && !s.off.objects.includes(o.name)}
                          disabled={s.off.objects.includes(o.name)}
                          selected={false}
                          onToggle={(on) => {
                            toggle('rules', `${o.name}/${r.name}`, on);
                          }}
                          onSelect={() => {
                            show({ kind: 'object', name: o.name });
                          }}
                        />
                      )),
                    )}
                  </Group>
                ) : null}
                {WORK_GROUPS.filter((g) => work.some((w) => w.kind === g.kind)).map((g) => (
                  <Group key={g.kind} title={g.title}>
                    {work
                      .filter((w) => w.kind === g.kind)
                      .map((w) => (
                        <Item
                          key={workKey(w)}
                          label={w.name}
                          on={!s.off.work.includes(workKey(w)) && possible.has(workKey(w))}
                          disabled={!possible.has(workKey(w))}
                          selected={selectedWork !== undefined && workKey(selectedWork) === workKey(w)}
                          onToggle={(on) => {
                            toggle('work', workKey(w), on);
                          }}
                          onSelect={() => {
                            show({ kind: 'work', work: w });
                          }}
                        />
                      ))}
                  </Group>
                ))}
              </div>
              <Button
                variant="outline"
                className="m-2 border-dashed"
                onClick={() => {
                  setCatalog(true);
                }}
              >
                <Plus aria-hidden />
                Add a module from the catalog
              </Button>
            </nav>
            {s.selected?.kind === 'asked' && asked.length > 0 ? (
              <AskedDetail
                requirements={asked}
                examples={p?.results.filter((r) => r.origin === 'blueprint') ?? []}
                onShow={(name) => {
                  const part = s.blueprint && partNamed(s.blueprint, name);
                  return part
                    ? () => {
                        show(part);
                      }
                    : undefined;
                }}
              />
            ) : selectedModule !== undefined ? (
              <ModuleDetail key={selectedModule} moduleKey={selectedModule} />
            ) : selectedWork ? (
              <WorkDetail key={workKey(selectedWork)} blueprint={s.blueprint} work={selectedWork} />
            ) : selectedObject ? (
              <ObjectDetail key={selectedObject.name} object={selectedObject} {...usesFor(selectedObject, s, modules, meta)} />
            ) : (
              <section className="grid min-w-0 flex-[999_1_30rem] place-items-center rounded-2xl bg-paper p-6 text-sm text-ink-muted shadow-sheet">
                Select anything in the setup to see it in full.
              </section>
            )}
          </>
        ) : draft.isPending ? (
          <>
            <Loading
              label="Drafting your setup"
              className="hidden min-h-0 min-w-56 flex-col gap-1 rounded-2xl bg-paper px-4 py-3.5 shadow-sheet lg:flex lg:w-[17rem] lg:shrink-0"
            >
              <b className="pb-3 font-semibold text-ink">Suggested setup</b>
              <RowsSkeleton rows={7} lead="icon" lines={1} className="py-1.5" />
            </Loading>
            <DetailLoading />
          </>
        ) : (
          <section className="hidden min-w-0 flex-1 flex-col justify-center gap-3 rounded-2xl border border-dashed border-rule-strong p-10 text-ink-muted lg:flex">
            <h2 className="text-lg font-semibold text-ink">Your setup shows here</h2>
            <p className="max-w-md leading-relaxed">
              The records you keep, their fields, stages and rules, the papers you print, the reports you read and the work that happens by
              itself. Select any of them to see it in full before anything is added.
            </p>
          </section>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-3 px-5 py-3">
        {onBack ? (
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft aria-hidden />
            Back
          </Button>
        ) : null}
        {s.phase === 'draft' ? (
          preview.isFetching && !p ? (
            <span className="inline-flex items-center gap-2 text-[13px] text-ink-muted">
              <Spinner />
              Checking the setup
            </span>
          ) : preview.error ? (
            <span className="inline-flex max-w-xl items-center gap-2 text-[13px] text-refused">
              <CircleAlert aria-hidden className="size-4" />
              {describeError(preview.error)}
            </span>
          ) : p && p.problems.length > 0 ? (
            <span className="inline-flex max-w-xl items-center gap-2 text-[13px] text-refused" title={p.problems.join('\n')}>
              <CircleAlert aria-hidden className="size-4 shrink-0" />
              <span className="truncate">{p.problems[0]}</span>
            </span>
          ) : p && failedScenarios.length > 0 ? (
            <span className="inline-flex items-center gap-2 text-[13px] text-attention">
              <CircleAlert aria-hidden className="size-4" />
              {failedScenarios.length} check{failedScenarios.length === 1 ? '' : 's'} did not pass:{' '}
              {failedScenarios
                .map((r) => r.name)
                .slice(0, 2)
                .join(', ')}
            </span>
          ) : p ? (
            <span className="inline-flex items-center gap-2 text-[13px] text-settled">
              <CircleCheck aria-hidden className="size-4" />
              Checked: nothing clashes{p.results.length > 0 ? ` and ${String(p.results.length)} tests pass` : ''}
            </span>
          ) : null
        ) : null}
        {p && p.problems.length === 0
          ? p.notices.map((n) => (
              <span key={n} className="inline-flex max-w-xl items-center gap-2 text-[13px] text-attention">
                <CircleAlert aria-hidden className="size-4 shrink-0" />
                {n}
              </span>
            ))
          : null}
        {(apply.error ?? confirm.error) ? <ErrorNote error={apply.error ?? confirm.error} /> : null}
        <span className="flex-1" />
        {counts ? (
          <span className="text-[13px] text-ink-muted">
            {counts.on} of {counts.all} selected
          </span>
        ) : null}
        {failedScenarios.length > 0 && ready ? (
          <Button
            variant="outline"
            disabled={apply.isPending || confirm.isPending}
            onClick={() => {
              finish(true);
            }}
          >
            Apply anyway
          </Button>
        ) : null}
        <Button
          disabled={
            !ready ||
            failedScenarios.length > 0 ||
            preview.isFetching ||
            apply.isPending ||
            confirm.isPending ||
            effective === undefined ||
            !hasContent(effective)
          }
          onClick={() => {
            finish(false);
          }}
        >
          {apply.isPending || confirm.isPending ? 'Applying' : use === 'onboarding' ? 'Apply setup' : 'Apply change'}
        </Button>
      </footer>
      <SimpleDialog
        open={catalog}
        onOpenChange={setCatalog}
        title="Add a module from the catalog"
        description="It joins the suggested setup; nothing is added until you apply."
        wide
        actions={
          <Button
            onClick={() => {
              setCatalog(false);
            }}
          >
            Done
          </Button>
        }
      >
        <div className="flex h-[60vh] flex-col">
          <CatalogBrowser
            chosen={[...moduleKeys]}
            onChange={(keys) => {
              const suggested = new Set(s.suggestions.map((m) => m.key));
              set({
                ...s,
                extra: keys.filter((k) => !suggested.has(k)),
                off: { ...s.off, modules: s.suggestions.map((m) => m.key).filter((k) => !keys.includes(k)) },
              });
            }}
          />
        </div>
      </SimpleDialog>
    </div>
  );
}

const named = (modules: readonly { name: string }[]): string => modules.map((m) => m.name).join(' and ');
const hasContent = (bp: Blueprint): boolean => bp.objects.length + workOf(bp).length > 0;

type Meta = ReturnType<typeof useWorkspace>['meta'];

/** What a blueprint record builds on: a chosen module's record, or one this workspace already has. */
function usesFor(o: BlueprintObject, s: Studio, modules: readonly string[], meta: Meta): { uses?: { label: string; from: string } } {
  for (const m of s.suggestions) {
    if (!modules.includes(m.key)) continue;
    const c = m.covers.find((x) => x.name === o.name);
    if (c) return { uses: { label: c.label, from: `from ${m.name}` } };
  }
  const match = s.matches.find((x) => x.name === o.name);
  if (match?.suggestion.action === 'reuse') {
    const existing = meta.object(match.suggestion.object);
    return { uses: { label: existing?.props.labelSingular ?? match.suggestion.object, from: 'already in this workspace' } };
  }
  return {};
}

function tagFor(o: BlueprintObject, s: Studio, modules: readonly string[], meta: Meta): string {
  const u = usesFor(o, s, modules, meta).uses;
  return u ? 'Adds to' : 'New';
}

function Group({ title, children }: { title: string; children: React.ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2.5 pb-1 pt-2.5 text-[12.5px] font-semibold text-ink-muted">{title}</span>
      <ul>{children}</ul>
    </div>
  );
}

function Item({
  label,
  icon,
  on,
  tag,
  selected,
  disabled,
  onToggle,
  onSelect,
}: {
  label: string;
  icon?: string;
  on: boolean;
  tag?: string | undefined;
  selected: boolean;
  disabled?: boolean;
  onToggle: (on: boolean) => void;
  onSelect: () => void;
}): ReactElement {
  return (
    <li className={cn('grid grid-cols-[16px_1fr_auto] items-center gap-2.5 rounded-[9px] px-2.5 py-2', selected && 'bg-ground')}>
      <Checkbox
        aria-label={`Include ${label}`}
        checked={on}
        disabled={disabled === true}
        onCheckedChange={(v) => {
          onToggle(v === true);
        }}
      />
      <button
        type="button"
        className={cn('flex min-w-0 items-center gap-2 text-left text-sm', on ? 'text-ink' : 'text-ink-muted line-through')}
        aria-current={selected ? 'true' : undefined}
        onClick={onSelect}
      >
        {icon !== undefined ? <IconByName name={icon} className="size-4 shrink-0 text-ink-muted" strokeWidth={1.8} /> : null}
        <span className="truncate">{label}</span>
      </button>
      {tag !== undefined ? (
        <span
          className={cn(
            'rounded-[5px] border px-1.5 text-[11.5px]',
            tag === 'New' ? 'border-attention/30 bg-attention-soft text-ink' : 'border-rule text-ink-muted',
          )}
        >
          {tag}
        </span>
      ) : (
        <span />
      )}
    </li>
  );
}

/** The conversation: describe, answer the questions, then ask for changes in your own words. */
function Chat({
  use,
  studio: s,
  thinking,
  error,
  busy,
  onStart,
  onAnswers,
  onDraft,
  onAsk,
  onShow,
  onRestart,
}: {
  use: StudioUse;
  studio: Studio;
  thinking: string | undefined;
  error: unknown;
  busy: boolean;
  onStart: (text: string) => void;
  onAnswers: (a: Record<string, string>) => void;
  onDraft: () => void;
  onAsk: (text: string) => void;
  onShow: (name: string) => void;
  onRestart: () => void;
}): ReactElement {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [s.messages.length, s.phase, thinking]);
  const describing = s.phase === 'describe';
  const send = (): void => {
    const t = text.trim();
    if (t.length < (describing ? 10 : 2) || busy) return;
    setText('');
    if (describing) onStart(t);
    else onAsk(t);
  };
  return (
    <section
      aria-label="Assistant"
      className={cn(
        'flex min-h-[28rem] min-w-0 flex-col rounded-2xl bg-paper shadow-sheet lg:min-h-0',
        s.blueprint ? 'lg:w-[28rem] lg:shrink-0' : 'mx-auto w-full max-w-2xl lg:flex-1',
      )}
    >
      <div className="flex items-center gap-2.5 border-b border-rule px-4 py-3.5">
        <b className="flex-1 font-semibold text-ink">Assistant</b>
        {s.drafts > 0 ? <span className="text-[12.5px] text-ink-muted">Draft {s.drafts}</span> : null}
        {s.messages.length > 0 ? (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onRestart}>
            Start over
          </Button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4" aria-live="polite">
        {s.messages.length === 0 ? (
          <div className="flex flex-col gap-2 py-6">
            <h2 className="text-[22px] font-semibold tracking-tight text-ink">
              {use === 'onboarding' ? 'What does your business do?' : 'What should change?'}
            </h2>
            <p className="max-w-prose leading-relaxed text-ink-muted">
              {use === 'onboarding'
                ? 'Tell it in your own words: what you sell or do, who pays you and how, and the steps work goes through. It asks a few questions, then drafts a setup for you to check.'
                : 'Say what you need in your own words: new kinds of records, fields, stages, rules, amounts worked out for you, documents, reports or workflows. It builds on what the workspace already keeps and drafts the change for you to check.'}
            </p>
          </div>
        ) : null}
        {s.messages.map((m, i) =>
          m.from === 'me' ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[84%] whitespace-pre-line rounded-[14px_14px_4px_14px] bg-ground px-3.5 py-2.5 leading-relaxed text-ink">
                {m.text}
              </p>
            </div>
          ) : (
            <div key={i} className="grid grid-cols-[28px_1fr] items-start gap-2.5">
              <span aria-hidden className="grid size-7 place-items-center rounded-[9px] bg-night text-night-accent">
                <Bot className="size-[15px]" strokeWidth={2} />
              </span>
              <div className="flex min-w-0 flex-col gap-2">
                <p className="leading-relaxed text-ink">{m.text}</p>
                {m.refs !== undefined && m.refs.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {m.refs.map((r) => (
                      <Button
                        key={r}
                        variant="outline"
                        size="sm"
                        className="h-7 text-[12.5px]"
                        onClick={() => {
                          onShow(r);
                        }}
                      >
                        <Eye aria-hidden />
                        {r}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ),
        )}
        {s.phase === 'questions' ? (
          <div className="flex flex-col gap-3 rounded-xl border border-rule p-3.5">
            {s.questions.map((q) => (
              <label key={q.id} className="flex flex-col gap-1.5">
                <span className="font-medium text-ink">{q.question}</span>
                <span className="text-[12.5px] text-ink-muted">{q.why}</span>
                <Textarea
                  rows={2}
                  value={s.answers[q.id] ?? ''}
                  onChange={(e) => {
                    onAnswers({ ...s.answers, [q.id]: e.target.value });
                  }}
                />
              </label>
            ))}
            <Button disabled={busy} onClick={onDraft}>
              {busy ? <Spinner /> : null}
              Draft my setup
            </Button>
          </div>
        ) : null}
        {thinking !== undefined ? (
          <div className="flex items-center gap-2 text-sm text-ink-muted">
            <Spinner />
            {thinking}
          </div>
        ) : null}
        {error ? <ErrorNote error={error} /> : null}
        <div ref={end} />
      </div>
      {s.phase !== 'questions' ? (
        <form
          className="border-t border-rule p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <div className="flex flex-col gap-2 rounded-xl border border-rule px-3.5 py-2.5 focus-within:border-ink/40">
            <Textarea
              aria-label={describing ? (use === 'onboarding' ? 'Describe your business' : 'Describe the change') : 'Ask for a change'}
              rows={describing ? 5 : 2}
              className="resize-none border-0 p-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
              placeholder={
                describing
                  ? use === 'onboarding'
                    ? 'We run three pharmacies. We sell over the counter and to clinics on credit…'
                    : 'Deliveries need a reason when they are late, and a manager approves refunds…'
                  : 'Ask for a change, in your own words'
              }
              value={text}
              onChange={(e) => {
                setText(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="flex items-center gap-2">
              <span className="flex-1 text-xs text-ink-muted">
                {describing ? 'Takes about a minute. It may ask a few questions.' : 'Changes show in the setup before anything is added.'}
              </span>
              <Button
                type="submit"
                size="icon"
                aria-label={describing ? 'Draft my setup' : 'Send'}
                disabled={busy || text.trim().length < (describing ? 10 : 2)}
              >
                <ArrowUp aria-hidden />
              </Button>
            </div>
          </div>
        </form>
      ) : null}
    </section>
  );
}
