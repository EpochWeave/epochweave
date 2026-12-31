import type { AiQuestion, WorkflowStep, WorkflowValue } from '@ew/shared/contracts';
import { Button, FormField, Input, OptionSelect, Textarea, ToggleGroup, ToggleGroupItem } from '@ew/ui/components';
import { Plus, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { keyFromLabel } from '../../shared/metadata/changes';
import { useWorkspace } from '../../shared/workspace/workspace';
import type { AnyStep } from './domain/step-tree';
import type { Variable } from './domain/variables';
import { ValueInput } from './fields';

type Choice = NonNullable<AiQuestion['choices']>[number];

const KINDS: readonly { readonly value: AiQuestion['type']; readonly label: string }[] = [
  { value: 'choice', label: 'One of some choices' },
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'bool', label: 'Yes or no' },
];
const MOST = 20;

/** "Use AI": writes a text, or answers questions about the data for the steps after it. */
export function AiForm({
  st,
  onChange,
  variables,
}: {
  st: AnyStep;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const questions = st['questions'] as readonly AiQuestion[] | undefined;
  const { questions: _q, maxWords: _m, ...rest } = st;
  const change = (n: number, q: AiQuestion): void => {
    onChange({ ...st, questions: (questions ?? []).map((x, i) => (i === n ? q : x)) });
  };
  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label="What it does"
        className="w-full"
        value={questions ? 'answer' : 'write'}
        onValueChange={(v) => {
          if (v === 'answer' && !questions) onChange({ ...rest, instructions: '', questions: [newQuestion([])] });
          if (v === 'write' && questions) onChange({ ...rest, maxWords: 120 });
        }}
      >
        <ToggleGroupItem value="write" className="flex-1">
          Write a text
        </ToggleGroupItem>
        <ToggleGroupItem value="answer" className="flex-1">
          Answer questions
        </ToggleGroupItem>
      </ToggleGroup>
      <ValueInput
        label="Data to use"
        raw
        value={st['input'] as WorkflowValue}
        variables={variables}
        placeholder="Insert what came in, or an earlier step"
        onChange={(v) => {
          const { input: _i, ...without } = st;
          onChange(v === undefined ? without : { ...without, input: v });
        }}
      />
      {questions ? (
        <div role="group" aria-label="Questions" className="flex flex-col gap-2.5">
          <span className="text-sm font-medium">What to find out</span>
          {questions.map((q, n) => (
            <QuestionFields
              key={q.key}
              n={n}
              question={q}
              onChange={(next) => {
                change(n, next);
              }}
              {...(questions.length > 1
                ? {
                    onRemove: () => {
                      onChange({ ...st, questions: questions.filter((_, i) => i !== n) });
                    },
                  }
                : {})}
            />
          ))}
          {questions.length < MOST ? (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                onChange({ ...st, questions: [...questions, newQuestion(questions)] });
              }}
            >
              <Plus aria-hidden />
              Add a question
            </Button>
          ) : null}
        </div>
      ) : null}
      <ValueInput
        label={questions ? 'Good to know' : 'What to write'}
        multiline
        value={st['instructions'] as WorkflowValue}
        variables={variables}
        placeholder={
          questions
            ? 'What your words mean, such as "Urgent is anything due today"'
            : "Summarise this week's sales for the team in five lines"
        }
        onChange={(v) => {
          onChange({ ...st, instructions: v ?? '' });
        }}
      />
      {questions ? null : (
        <FormField label="About how many words">
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              className="w-28"
              value={typeof st['maxWords'] === 'number' ? String(st['maxWords']) : ''}
              onChange={(e) => {
                const n = Number(e.target.value);
                const { maxWords: _w, ...without } = st;
                onChange(Number.isInteger(n) && n >= 10 && n <= 2000 ? { ...without, maxWords: n } : without);
              }}
            />
          )}
        </FormField>
      )}
      <p className="text-xs text-ink-muted">
        {questions ? 'What the data does not say stays empty. ' : ''}
        The workspace’s AI model does this; it counts toward the month’s AI use.
      </p>
    </div>
  );
}

function QuestionFields({
  n,
  question: q,
  onChange,
  onRemove,
}: {
  n: number;
  question: AiQuestion;
  onChange: (q: AiQuestion) => void;
  onRemove?: () => void;
}): ReactElement {
  const { choices, ...plain } = q;
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border border-rule p-2.5">
      <legend className="sr-only">Question {n + 1}</legend>
      <div className="flex items-center gap-1">
        <Input
          aria-label={`Question ${String(n + 1)}`}
          placeholder="Such as: What kind of request is it?"
          value={q.label}
          maxLength={200}
          onChange={(e) => {
            onChange({ ...q, label: e.target.value });
          }}
        />
        {onRemove ? (
          <Button variant="ghost" size="icon-sm" aria-label={`Remove question ${String(n + 1)}`} onClick={onRemove}>
            <X aria-hidden />
          </Button>
        ) : null}
      </div>
      <OptionSelect
        aria-label={`Kind of answer ${String(n + 1)}`}
        value={q.type}
        options={[...KINDS]}
        onValueChange={(v) => {
          const type = KINDS.find((k) => k.value === v)?.value ?? 'text';
          onChange(type === 'choice' ? { ...plain, type, choices: choices ?? [] } : { ...plain, type });
        }}
      />
      {q.type === 'choice' ? (
        <Choices
          n={n}
          choices={choices ?? []}
          onChange={(next) => {
            onChange({ ...q, choices: next });
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** One choice a line, or those of a field, so that the answer can be put into it. */
function Choices({ n, choices, onChange }: { n: number; choices: readonly Choice[]; onChange: (c: Choice[]) => void }): ReactElement {
  const { meta } = useWorkspace();
  const [text, setText] = useState(choices.map((c) => c.label).join('\n'));
  const lists = meta.objects().flatMap((o) =>
    meta
      .fields(o.props.key)
      .filter((f) => f.props.type === 'select' && (f.props.options?.length ?? 0) > 1)
      .map((f) => ({
        value: `${o.props.key}.${f.props.key}`,
        label: `${o.props.labelSingular}: ${f.props.label}`,
        options: f.props.options ?? [],
      })),
  );
  const like = lists.find((l) => l.options.length === choices.length && l.options.every((o, i) => o.id === choices[i]?.id));
  return (
    <>
      {lists.length > 0 ? (
        <OptionSelect
          aria-label={`Choices of question ${String(n + 1)} from a field`}
          placeholder="Take the choices of a field"
          value={like?.value}
          options={lists.map(({ value, label }) => ({ value, label }))}
          onValueChange={(v) => {
            const options = lists.find((l) => l.value === v)?.options ?? [];
            setText(options.map((o) => o.label).join('\n'));
            onChange(options.map(({ id, label }) => ({ id, label })));
          }}
        />
      ) : null}
      <Textarea
        aria-label={`Choices of question ${String(n + 1)}`}
        rows={3}
        placeholder={'One choice on each line'}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(choicesIn(e.target.value, choices));
        }}
      />
    </>
  );
}

/** The choices written one a line. One that was there keeps its id, so that what uses it still works. */
export function choicesIn(text: string, before: readonly Choice[]): Choice[] {
  const labels = [
    ...new Set(
      text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ].slice(0, 40);
  const used = new Set<string>();
  return labels.map((label, i) => {
    const was = before.find((c) => c.label === label)?.id;
    const base = was ?? (keyFromLabel(label) || `choice${String(i + 1)}`);
    let id = base;
    for (let k = 2; used.has(id); k++) id = `${base}${String(k)}`;
    used.add(id);
    return { id, label };
  });
}

/** A question keeps its key, so that what uses the answer still finds it when the question is worded anew. */
function newQuestion(questions: readonly AiQuestion[]): AiQuestion {
  let n = questions.length + 1;
  while (questions.some((q) => q.key === `answer${String(n)}`)) n += 1;
  return { key: `answer${String(n)}`, label: '', type: 'choice', choices: [] };
}
