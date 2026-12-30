import type { WorkflowStep, WorkflowValue } from '@ew/shared/contracts';
import { Button, Checkbox, FormField, Input, OptionSelect } from '@ew/ui/components';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { keyFromLabel } from '../../shared/metadata/changes';
import { useRead } from '../../shared/workspace/workspace';
import { dataName } from './data-picker';
import type { AnyStep } from './domain/step-tree';
import type { Variable } from './domain/variables';
import { ValueInput } from './fields';

interface Assignees {
  readonly roles?: readonly string[];
  readonly users?: readonly { readonly $formula: string }[];
}

/** Who is asked: everyone with a role, whoever started the workflow, or the person a field names. */
export function WhoIsAsked({
  label,
  value,
  variables,
  onChange,
}: {
  label: string;
  value: Assignees;
  variables: readonly Variable[];
  onChange: (a: Assignees) => void;
}): ReactElement {
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  const people = variables.filter((v) => v.field.type === 'person');
  const [role] = value.roles ?? [];
  const user = value.users?.[0]?.$formula;
  const known = user === undefined || people.some((v) => v.path === user);
  return (
    <FormField label={label}>
      {(p) => (
        <OptionSelect
          {...p}
          value={role !== undefined ? `role:${role}` : user !== undefined ? `user:${user}` : undefined}
          loading={roles.isLoading}
          options={[
            ...people.map((v) => ({ value: `user:${v.path}`, label: v.path === 'startedBy' ? v.label : dataName(v) })),
            ...(known ? [] : [{ value: `user:${user}`, label: user }]),
            ...(roles.data ?? []).map((r) => ({ value: `role:${r.key}`, label: `Everyone with the role ${r.label}` })),
          ]}
          onValueChange={(v) => {
            const what = v.slice(5);
            onChange(v.startsWith('role:') ? { roles: [what] } : { users: [{ $formula: what }] });
          }}
        />
      )}
    </FormField>
  );
}

interface Question {
  readonly key: string;
  readonly label: string;
  readonly type: string;
  readonly required?: boolean;
}

const KINDS = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'money', label: 'Amount of money' },
  { value: 'date', label: 'Date' },
  { value: 'bool', label: 'Yes or no' },
];
const MOST = 50;

/** "Ask for information": who is asked, and the questions. Later steps use the answers by their question. */
export function AskForm({
  st,
  onChange,
  variables,
}: {
  st: AnyStep;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const questions = (st['fields'] as Question[] | undefined) ?? [];
  const set = (fields: readonly Question[]): void => {
    onChange({ ...st, fields });
  };
  const change = (n: number, patch: Partial<Question>): void => {
    set(questions.map((q, i) => (i === n ? { ...q, ...patch } : q)));
  };
  const swap = (n: number, m: number): void => {
    const [a, b] = [questions[n], questions[m]];
    if (a && b) set(questions.map((q, i) => (i === n ? b : i === m ? a : q)));
  };
  return (
    <div className="flex flex-col gap-4">
      <FormField label="Title">
        {(p) => (
          <Input
            {...p}
            value={typeof st['title'] === 'string' ? st['title'] : ''}
            maxLength={200}
            onChange={(e) => {
              onChange({ ...st, title: e.target.value });
            }}
          />
        )}
      </FormField>
      <WhoIsAsked
        label="Who fills it in"
        value={(st['assignees'] as Assignees | undefined) ?? {}}
        variables={variables}
        onChange={(assignees) => {
          onChange({ ...st, assignees });
        }}
      />
      <div role="group" aria-label="Questions" className="flex flex-col gap-2.5">
        <span className="text-sm font-medium">Questions</span>
        {questions.map((q, n) => (
          <fieldset key={q.key} className="flex flex-col gap-2 rounded-lg border border-rule p-2.5">
            <legend className="sr-only">Question {n + 1}</legend>
            <div className="flex items-center gap-1">
              <Input
                aria-label={`Question ${String(n + 1)}`}
                value={q.label}
                maxLength={120}
                onChange={(e) => {
                  change(n, { label: e.target.value });
                }}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Move question ${String(n + 1)} up`}
                disabled={n === 0}
                onClick={() => {
                  swap(n, n - 1);
                }}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Move question ${String(n + 1)} down`}
                disabled={n === questions.length - 1}
                onClick={() => {
                  swap(n, n + 1);
                }}
              >
                <ArrowDown aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove question ${String(n + 1)}`}
                disabled={questions.length === 1}
                onClick={() => {
                  set(questions.filter((_, i) => i !== n));
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-40 flex-1">
                <OptionSelect
                  aria-label={`Kind of question ${String(n + 1)}`}
                  value={q.type}
                  options={KINDS}
                  onValueChange={(type) => {
                    change(n, { type });
                  }}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={q.required === true}
                  onCheckedChange={(on) => {
                    const { required: _r, ...rest } = q;
                    set(questions.map((x, i) => (i === n ? (on === true ? { ...rest, required: true } : rest) : x)));
                  }}
                />
                Must be answered
              </label>
            </div>
          </fieldset>
        ))}
        {questions.length < MOST ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              set([...questions, newQuestion(questions)]);
            }}
          >
            <Plus aria-hidden />
            Add a question
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A question keeps the key it was made with, so that renaming it breaks nothing that uses the answer. */
export function newQuestion(questions: readonly Question[]): Question {
  const label = `Question ${String(questions.length + 1)}`;
  const base = keyFromLabel(label);
  let key = base;
  for (let n = 2; questions.some((q) => q.key === key); n++) key = `${base}x${String(n)}`;
  return { key, label, type: 'text', required: true };
}

/** Somebody else who gets a copy of an email. */
export function CopyTo({
  st,
  onChange,
  variables,
}: {
  st: AnyStep;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  return (
    <ValueInput
      label="Copy to"
      placeholder="Optional"
      value={st['cc'] as WorkflowValue | undefined}
      variables={variables}
      onChange={(v) => {
        const { cc: _c, ...rest } = st;
        onChange(v === undefined ? rest : { ...rest, cc: v });
      }}
    />
  );
}
