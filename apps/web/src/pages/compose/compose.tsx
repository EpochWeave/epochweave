import type { Blueprint } from '@ew/composer/blueprint';
import { Button, Checkbox, EmptyState, FormField, Input, Spinner, StatusBadge, Textarea, cn, notify } from '@ew/ui/components';
import { CheckCircle2, CircleX, Sparkles } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { describeError } from '../../api/client';
import { ErrorNote, PageHeader, Section } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import { BlueprintEditor, type Decision, type Match } from './blueprint-editor';

interface Question {
  readonly id: string;
  readonly question: string;
  readonly why: string;
  readonly suggestedAnswer: string;
}
interface Preview {
  readonly title: string;
  readonly changeSet: { ops: { entry: { id: string; type: string } }[] };
  readonly problems: readonly string[];
  readonly matches: readonly Match[];
  readonly decisions: Record<string, Decision>;
  readonly report: { ok: boolean; issues: { severity: string; message: string }[] } | null;
  readonly results: readonly { name: string; origin: string; ok: boolean; steps: { index: number; ok: boolean; message: string }[] }[];
  readonly passed: boolean;
  readonly metadataVersion: number;
}

interface Draft {
  step: 'describe' | 'questions' | 'blueprint' | 'preview';
  description: string;
  summary?: string;
  questions: Question[];
  answers: Record<string, string>;
  blueprint?: Blueprint;
  matches: Match[];
  decisions: Record<string, Decision>;
}

const EMPTY: Draft = { step: 'describe', description: '', questions: [], answers: {}, matches: [], decisions: {} };
const storageKey = (ws: string): string => `ew.compose.${ws}`;
const load = (ws: string): Draft => {
  try {
    const raw = window.localStorage.getItem(storageKey(ws));
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) } : EMPTY;
  } catch {
    return EMPTY;
  }
};
const keep = (ws: string, d: Draft): void => {
  try {
    window.localStorage.setItem(storageKey(ws), JSON.stringify(d));
  } catch {
    // Without storage the draft lasts as long as the page.
  }
};

const STEPS = [
  { key: 'describe', label: 'Describe' },
  { key: 'questions', label: 'Questions' },
  { key: 'blueprint', label: 'Blueprint' },
  { key: 'preview', label: 'Test and build' },
] as const;

/** Build with AI: describe the system, answer a few questions, adjust the blueprint, test, build. */
export function Compose(): ReactElement {
  const { id: ws, can, meta } = useWorkspace();
  const status = useRead<{ configured: boolean }>('ai.status');
  const [draft, setDraftState] = useState<Draft>(() => load(ws));
  const setDraft = (d: Draft): void => {
    setDraftState(d);
    keep(ws, d);
  };
  const interview = useWrite<{ description: string }, { summary: string; questions: Question[] }>('composer.interview');
  const write = useWrite<
    { description: string; answers: { question: string; answer: string }[] },
    { blueprint: Blueprint; matches: Match[] }
  >('composer.draft');
  const revise = useWrite<{ blueprint: Blueprint; request: string }, { blueprint: Blueprint; matches: Match[] }>('composer.revise');
  const preview = useWrite<{ blueprint: Blueprint; decisions: Record<string, Decision> }, Preview>('composer.preview');
  const apply = useWrite<
    { blueprint: Blueprint; decisions: Record<string, Decision>; expectedVersion: number; acceptFailedScenarios?: boolean },
    { version: number; title: string }
  >('composer.apply');
  const navigate = useNavigate();
  const [request, setRequest] = useState('');
  const [acceptFailures, setAcceptFailures] = useState(false);
  const busy = interview.isPending || write.isPending || revise.isPending || preview.isPending || apply.isPending;
  const error = interview.error ?? write.error ?? revise.error ?? preview.error ?? apply.error;

  if (status.data?.configured === false)
    return (
      <>
        <PageHeader icon={Sparkles} title="Build with AI" />
        <div className="max-w-2xl px-6 py-6">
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
              : 'Ask someone who manages connections to set it up. You can still build by hand in the builder.'}
          </EmptyState>
        </div>
      </>
    );

  const toBlueprint = (r: { blueprint: Blueprint; matches: Match[] }): void => {
    setDraft({
      ...draft,
      step: 'blueprint',
      blueprint: r.blueprint,
      matches: r.matches,
      decisions: Object.fromEntries(r.matches.map((m) => [m.name, m.suggestion])),
    });
    preview.reset();
  };
  const ask = (): void => {
    interview.mutate(
      { description: draft.description },
      {
        onSuccess: (r) => {
          setDraft({
            ...draft,
            step: 'questions',
            summary: r.summary,
            questions: r.questions,
            answers: Object.fromEntries(r.questions.map((q) => [q.id, q.suggestedAnswer])),
          });
        },
      },
    );
  };
  const writeBlueprint = (): void => {
    write.mutate(
      {
        description: draft.description,
        answers: draft.questions.map((q) => ({ question: q.question, answer: draft.answers[q.id] ?? q.suggestedAnswer })),
      },
      { onSuccess: toBlueprint },
    );
  };
  const test = (): void => {
    if (!draft.blueprint) return;
    preview.mutate(
      { blueprint: draft.blueprint, decisions: draft.decisions },
      {
        onSuccess: () => {
          setDraft({ ...draft, step: 'preview' });
        },
      },
    );
  };
  const build = (): void => {
    if (!draft.blueprint || !preview.data) return;
    apply.mutate(
      {
        blueprint: draft.blueprint,
        decisions: draft.decisions,
        expectedVersion: preview.data.metadataVersion,
        ...(acceptFailures ? { acceptFailedScenarios: true } : {}),
      },
      {
        onSuccess: (r) => {
          notify({ tone: 'settled', message: `Built: ${r.title}` });
          const first = preview.data?.changeSet.ops.find((o) => o.entry.type === 'object')?.entry.id.replace(/^object:/, '');
          setDraft(EMPTY);
          void navigate(first ? `/w/${ws}/o/${first}` : `/w/${ws}/builder`);
        },
      },
    );
  };
  const at = STEPS.findIndex((s) => s.key === draft.step);
  const p = preview.data;

  return (
    <>
      <PageHeader
        title="Build with AI"
        icon={Sparkles}
        description="Describe the system you need. The AI proposes a design you can change; it is tested before anything is built, and you build it."
        actions={
          draft.step !== 'describe' ? (
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(EMPTY);
                preview.reset();
              }}
            >
              Start over
            </Button>
          ) : undefined
        }
      />
      <ol className="flex flex-wrap gap-x-6 gap-y-2 border-b px-6 py-3 text-sm" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li
            key={s.key}
            aria-current={i === at ? 'step' : undefined}
            className={cn('flex items-center gap-2', i === at ? 'font-medium text-foreground' : 'text-muted-foreground')}
          >
            <span
              className={cn(
                'inline-flex size-5 items-center justify-center rounded-full border text-xs',
                i < at && 'border-primary bg-primary text-primary-foreground',
                i === at && 'border-primary text-primary',
              )}
            >
              {i + 1}
            </span>
            {s.label}
          </li>
        ))}
      </ol>
      <div className="flex max-w-5xl flex-col gap-6 px-6 py-6">
        {error ? <ErrorNote error={error} /> : null}

        {draft.step === 'describe' ? (
          <Section title="What should the system do?">
            <FormField
              label="Description"
              hint="Who uses it, what they keep track of, the stages things go through, and any rules. Plain words are best."
            >
              {(c) => (
                <Textarea
                  {...c}
                  className="min-h-40"
                  placeholder="We rent out flats in Nairobi. We need to track tenants, leases with monthly rent and a deposit, and whether a lease is draft, signed or ended."
                  value={draft.description}
                  onChange={(e) => {
                    setDraft({ ...draft, description: e.target.value });
                  }}
                />
              )}
            </FormField>
            <div className="flex gap-2">
              <Button disabled={busy || draft.description.trim().length < 10} onClick={ask}>
                {interview.isPending ? <Spinner /> : <Sparkles aria-hidden />}
                Continue
              </Button>
              <Button variant="outline" disabled={busy || draft.description.trim().length < 10} onClick={writeBlueprint}>
                Skip the questions
              </Button>
            </div>
          </Section>
        ) : null}

        {draft.step === 'questions' ? (
          <Section title="A few questions">
            {draft.summary ? <p className="max-w-prose text-muted-foreground">{draft.summary}</p> : null}
            {draft.questions.length === 0 ? <p className="text-muted-foreground">No questions: the description is clear enough.</p> : null}
            <div className="flex flex-col gap-4">
              {draft.questions.map((q) => (
                <FormField key={q.id} label={q.question} hint={q.why}>
                  {(c) => (
                    <Textarea
                      {...c}
                      className="min-h-16"
                      value={draft.answers[q.id] ?? ''}
                      onChange={(e) => {
                        setDraft({ ...draft, answers: { ...draft.answers, [q.id]: e.target.value } });
                      }}
                    />
                  )}
                </FormField>
              ))}
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft({ ...draft, step: 'describe' });
                }}
              >
                Back
              </Button>
              <Button disabled={busy} onClick={writeBlueprint}>
                {write.isPending ? <Spinner /> : <Sparkles aria-hidden />}
                Write the blueprint
              </Button>
            </div>
          </Section>
        ) : null}

        {draft.step === 'blueprint' && draft.blueprint ? (
          <>
            <p className="max-w-prose text-muted-foreground">{draft.blueprint.summary}</p>
            <BlueprintEditor
              blueprint={draft.blueprint}
              onChange={(b) => {
                setDraft({ ...draft, blueprint: b });
              }}
              matches={draft.matches}
              decisions={draft.decisions}
              onDecisions={(d) => {
                setDraft({ ...draft, decisions: d });
              }}
              existingNames={meta.objects().map((o) => o.props.labelSingular)}
            />
            <div className="flex flex-wrap items-end gap-2 border-t pt-4">
              <div className="min-w-64 flex-1">
                <FormField label="Ask the AI for changes">
                  {(c) => (
                    <Input
                      {...c}
                      placeholder="Leases can also be cancelled before they are signed"
                      value={request}
                      onChange={(e) => {
                        setRequest(e.target.value);
                      }}
                    />
                  )}
                </FormField>
              </div>
              <Button
                variant="outline"
                disabled={busy || request.trim().length < 2}
                onClick={() => {
                  if (draft.blueprint)
                    revise.mutate(
                      { blueprint: draft.blueprint, request },
                      {
                        onSuccess: (r) => {
                          setRequest('');
                          toBlueprint(r);
                        },
                      },
                    );
                }}
              >
                {revise.isPending ? <Spinner /> : <Sparkles aria-hidden />}
                Change it
              </Button>
              <Button className="ml-auto" disabled={busy} onClick={test}>
                {preview.isPending ? <Spinner /> : null}
                Test the design
              </Button>
            </div>
          </>
        ) : null}

        {draft.step === 'preview' && p ? (
          <>
            <Section title={p.title}>
              <p className="text-muted-foreground">
                {p.changeSet.ops.length} changes: {summarize(p.changeSet.ops.map((o) => o.entry.type))}.
              </p>
              {p.problems.length > 0 ? (
                <div role="alert" className="flex flex-col gap-1 border-l-2 border-destructive pl-3">
                  <p className="font-medium text-destructive">Fix these in the blueprint first</p>
                  <ul className="text-sm">
                    {p.problems.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {(p.report?.issues ?? []).filter((x) => x.severity !== 'info').length > 0 ? (
                <ul className="text-sm">
                  {(p.report?.issues ?? [])
                    .filter((x) => x.severity !== 'info')
                    .map((x) => (
                      <li key={x.message} className={x.severity === 'error' ? 'text-destructive' : 'text-attention'}>
                        {x.message}
                      </li>
                    ))}
                </ul>
              ) : null}
            </Section>
            <Section title={`Tests: ${String(p.results.filter((r) => r.ok).length)} of ${String(p.results.length)} passed`}>
              <ul className="flex flex-col gap-1.5">
                {p.results.map((r) => (
                  <li key={r.name}>
                    <details open={!r.ok} className="rounded-md border bg-card px-3 py-2">
                      <summary className="flex cursor-pointer items-center gap-2 text-sm">
                        {r.ok ? (
                          <CheckCircle2 className="size-4 text-settled" aria-label="Passed" />
                        ) : (
                          <CircleX className="size-4 text-destructive" aria-label="Failed" />
                        )}
                        <span className="flex-1">{r.name}</span>
                        <StatusBadge tone={r.origin === 'blueprint' ? 'thread' : 'neutral'}>
                          {r.origin === 'blueprint' ? 'From the blueprint' : 'Generated'}
                        </StatusBadge>
                      </summary>
                      <ol className="mt-2 list-decimal pl-5 text-sm">
                        {r.steps.map((s) => (
                          <li key={s.index} className={s.ok ? 'text-muted-foreground' : 'text-destructive'}>
                            {s.message}
                          </li>
                        ))}
                      </ol>
                    </details>
                  </li>
                ))}
              </ul>
            </Section>
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft({ ...draft, step: 'blueprint' });
                }}
              >
                Back to the blueprint
              </Button>
              {p.results.some((r) => !r.ok) && p.problems.length === 0 ? (
                <label className="inline-flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={acceptFailures}
                    onCheckedChange={(v) => {
                      setAcceptFailures(v === true);
                    }}
                  />
                  Build even though some tests failed
                </label>
              ) : null}
              <Button
                className="ml-auto"
                disabled={busy || p.problems.length > 0 || p.report?.ok !== true || (!p.passed && !acceptFailures)}
                onClick={build}
              >
                {apply.isPending ? <Spinner /> : null}
                Build it
              </Button>
            </div>
            {apply.error ? <p className="text-sm text-destructive">{describeError(apply.error)}</p> : null}
          </>
        ) : null}
      </div>
    </>
  );
}

function summarize(types: readonly string[]): string {
  const n = (t: string): number => types.filter((x) => x === t).length;
  const parts = [
    [n('object'), 'object', 'objects'],
    [n('field'), 'field', 'fields'],
    [n('flow'), 'status flow', 'status flows'],
    [n('view'), 'view', 'views'],
  ] as const;
  return parts
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${String(count)} ${count === 1 ? one : many}`)
    .join(', ');
}
