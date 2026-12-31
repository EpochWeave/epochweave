import { Button, Checkbox, Input, OptionSelect, SimpleDialog } from '@ew/ui/components';
import {
  canCheck,
  checksModel,
  checkText,
  COMPARISONS,
  comparable,
  comparisonsFor,
  DATE_WORDS,
  MOST_CONDITIONS,
  readChecks,
  unfinished,
  type Check,
  type Comparing,
  type Comparison,
  type FieldProps,
} from '@ew/shared/contracts';
import { Plus, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useApply } from '../../shared/metadata/apply';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';

const VALUE = '__value__';

/** Fields a person can write a check about, by their label. */
export function useCheckFields(object: string): FieldProps[] {
  const { meta } = useWorkspace();
  return meta.allFields(object).map((f) => f.props);
}

/** Whether every check says all it needs to. */
export const allFinished = (checks: readonly Check[], fields: readonly FieldProps[]): boolean =>
  checks.every((c) => unfinished(c, fields) === undefined);

/** Checks as sentences: a field, how it compares, with what, and what people are told when it is not so. */
export function CheckList({
  object,
  checks,
  add,
  onSave = false,
  onChange,
}: {
  object: string;
  checks: readonly Check[];
  /** The button that adds one. */
  add: string;
  /** They hold whenever a record is saved, so that other records can be kept from breaking them. */
  onSave?: boolean;
  onChange: (checks: Check[]) => void;
}): ReactElement {
  const fields = useCheckFields(object);
  const choices = fields.filter(canCheck);
  const { meta } = useWorkspace();
  const figures = onSave ? meta.figuresOfOthers(object) : new Set<string>();
  const change = (at: number, next: Check): void => {
    const old = checks[at];
    // The words follow the check until someone writes their own.
    const own = old !== undefined && old.message !== checkText(old, fields);
    onChange(checks.map((c, n) => (n === at ? { ...next, message: own ? next.message : checkText(next, fields) } : c)));
  };
  return (
    <div className="flex flex-col gap-3">
      {checks.map((c, n) => (
        <CheckRow
          key={n}
          n={n + 1}
          check={c}
          fields={choices}
          figures={figures}
          onChange={(next) => {
            change(n, next);
          }}
          onMessage={(message) => {
            onChange(checks.map((x, i) => (i === n ? { ...x, message } : x)));
          }}
          onRemove={() => {
            onChange(checks.filter((_, i) => i !== n));
          }}
        />
      ))}
      {choices[0] ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            const [f] = choices;
            if (!f) return;
            const made: Check = {
              field: f.key,
              is: comparisonsFor(f)[0] ?? 'filled',
              ...(figures.has(f.key) ? { always: true } : {}),
              message: '',
            };
            onChange([...checks, { ...made, message: checkText(made, fields) }]);
          }}
        >
          <Plus aria-hidden />
          {add}
        </Button>
      ) : (
        <p className="text-sm text-ink-muted">Add a field first.</p>
      )}
    </div>
  );
}

/** A field, how it compares and with what, one choice after the other. `of` names it for who cannot see it: "check 1". */
function Sentence({
  of,
  comparing: c,
  fields,
  onChange,
}: {
  of: string;
  comparing: Comparing;
  fields: readonly FieldProps[];
  onChange: (c: Comparing) => void;
}): ReactElement {
  const f = fields.find((x) => x.key === c.field);
  const others = f ? comparable(f, fields) : [];
  const compared = c.is !== 'filled' && c.is !== 'empty';
  const isDate = f?.type === 'date' || f?.type === 'datetime';
  const bare: Comparing = { field: c.field, is: c.is };
  return (
    <>
      <div className="min-w-36 flex-1">
        <OptionSelect
          aria-label={`Field of ${of}`}
          value={c.field}
          options={fields.map((x) => ({ value: x.key, label: x.label }))}
          onValueChange={(field) => {
            const next = fields.find((x) => x.key === field);
            const fits = next ? comparisonsFor(next) : [];
            onChange({
              field,
              is: fits.includes(c.is) ? c.is : (fits[0] ?? 'filled'),
              ...(next?.type === 'boolean' ? { value: 'true' } : {}),
            });
          }}
        />
      </div>
      <div className="min-w-36 flex-1">
        <OptionSelect
          aria-label={`Comparison of ${of}`}
          value={c.is}
          options={(f ? comparisonsFor(f) : []).map((k) => ({
            value: k,
            label: (isDate ? DATE_WORDS[k] : undefined) ?? COMPARISONS[k],
          }))}
          onValueChange={(is) => {
            onChange(is === 'filled' || is === 'empty' ? { ...bare, is } : { ...c, is: is as Comparison });
          }}
        />
      </div>
      {compared && others.length > 0 ? (
        <div className="min-w-36 flex-1">
          <OptionSelect
            aria-label={`Compared with, ${of}`}
            value={c.other ?? VALUE}
            options={[{ value: VALUE, label: isDate ? 'A day' : 'This' }, ...others.map((x) => ({ value: x.key, label: x.label }))]}
            onValueChange={(other) => {
              onChange(other === VALUE ? { ...bare, value: '' } : { ...bare, other });
            }}
          />
        </div>
      ) : null}
      {compared && c.other === undefined && f ? (
        <div className="min-w-28 flex-1">
          <CheckValue
            label={`Value of ${of}`}
            field={f}
            value={c.value ?? ''}
            onChange={(value) => {
              onChange({ ...c, value });
            }}
          />
        </div>
      ) : null}
    </>
  );
}

function CheckRow({
  n,
  check: c,
  fields,
  figures,
  onChange,
  onMessage,
  onRemove,
}: {
  n: number;
  check: Check;
  fields: readonly FieldProps[];
  /** Fields that other records change. */
  figures: ReadonlySet<string>;
  onChange: (c: Check) => void;
  onMessage: (message: string) => void;
  onRemove: () => void;
}): ReactElement {
  const { when = [], message, always, ...comparing } = c;
  const followsOthers = (x: Comparing): boolean => figures.has(x.field) || (x.other !== undefined && figures.has(x.other));
  const missing = unfinished(c, fields);
  const set = (next: Comparing, conditions: readonly Comparing[]): void => {
    // On from the start for a figure that other records make: they are what would break it.
    const holds = followsOthers(next) && (followsOthers(comparing) ? always === true : true);
    onChange({ ...next, ...(conditions.length > 0 ? { when: conditions } : {}), ...(holds ? { always: true } : {}), message });
  };
  // What a check depends on is most often another field, one with choices.
  const next = fields.find((x) => x.key !== c.field && (x.options?.length ?? 0) > 0) ?? fields.find((x) => x.key !== c.field);
  return (
    <fieldset className="rounded-xl border border-rule p-3">
      <legend className="sr-only">Check {n}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Sentence
          of={`check ${String(n)}`}
          comparing={comparing}
          fields={fields}
          onChange={(x) => {
            set(x, when);
          }}
        />
        <Button variant="ghost" size="icon" aria-label={`Remove check ${String(n)}`} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      </div>
      {when.map((w, i) => {
        const of = `condition ${String(i + 1)} of check ${String(n)}`;
        return (
          <div key={i} className="mt-2 flex flex-wrap items-center gap-2">
            <span className="w-20 text-sm text-ink-muted">{i === 0 ? 'only when' : 'and'}</span>
            <Sentence
              of={of}
              comparing={w}
              fields={fields}
              onChange={(x) => {
                set(
                  comparing,
                  when.map((old, k) => (k === i ? x : old)),
                );
              }}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove ${of}`}
              onClick={() => {
                set(
                  comparing,
                  when.filter((_, k) => k !== i),
                );
              }}
            >
              <X aria-hidden />
            </Button>
          </div>
        );
      })}
      {next && when.length < MOST_CONDITIONS ? (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1.5 -ml-2 text-thread"
          aria-label={when.length === 0 ? `Ask check ${String(n)} only when` : `Add a condition to check ${String(n)}`}
          onClick={() => {
            const choices = next.options !== undefined && next.options.length > 0;
            set(comparing, [
              ...when,
              {
                field: next.key,
                is: choices || next.type === 'boolean' ? 'is' : (comparisonsFor(next)[0] ?? 'filled'),
                ...(next.type === 'boolean' ? { value: 'true' } : {}),
              },
            ]);
          }}
        >
          <Plus aria-hidden />
          {when.length === 0 ? 'Only when' : 'And'}
        </Button>
      ) : null}
      {followsOthers(comparing) ? (
        <label className="mt-2.5 flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={always === true}
            onCheckedChange={(on) => {
              onChange({ ...comparing, ...(when.length > 0 ? { when } : {}), ...(on === true ? { always: true } : {}), message });
            }}
          />
          <span>
            Refuse other records that would break it
            <span className="block text-ink-muted">Other records make this figure, such as a sale that lowers what is in stock.</span>
          </span>
        </label>
      ) : null}
      <label className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-ink-muted">If not, people read</span>
        <Input
          className="min-w-48 flex-1"
          value={message}
          onChange={(e) => {
            onMessage(e.target.value);
          }}
        />
      </label>
      {missing !== undefined ? <p className="mt-2 text-sm text-ink-muted">{missing}.</p> : null}
    </fieldset>
  );
}

function CheckValue({
  label,
  field: f,
  value,
  onChange,
}: {
  label: string;
  field: FieldProps;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  if (f.type === 'boolean')
    return (
      <OptionSelect
        aria-label={label}
        value={value === 'false' ? 'false' : 'true'}
        options={[
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]}
        onValueChange={onChange}
      />
    );
  if (f.options && f.options.length > 0)
    return (
      <OptionSelect
        aria-label={label}
        value={value === '' ? undefined : value}
        placeholder="Choose"
        options={f.options.map((o) => ({ value: o.id, label: o.label }))}
        onValueChange={onChange}
      />
    );
  const number = f.type === 'integer' || f.type === 'decimal' || f.type === 'money';
  return (
    <Input
      aria-label={label}
      type={f.type === 'date' || f.type === 'datetime' ? 'date' : 'text'}
      {...(number ? { inputMode: 'decimal' as const, className: 'text-right' } : {})}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
    />
  );
}

/** What must be so whenever a record of the object is saved. */
export function ObjectChecks({ object }: { object: string }): ReactElement {
  const { meta } = useWorkspace();
  const fields = useCheckFields(object);
  const [editing, setEditing] = useState(false);
  const id = `model:${object}.checks`;
  const model = meta.component(id);
  const saved = model ? readChecks(model.props, fields) : [];
  const many = meta.object(object)?.props.labelPlural.toLowerCase() ?? 'records';
  return (
    <Section
      title="Checks"
      actions={
        saved ? (
          <Button
            size="sm"
            onClick={() => {
              setEditing(true);
            }}
          >
            {saved.length === 0 ? 'Add checks' : 'Edit checks'}
          </Button>
        ) : undefined
      }
    >
      {!saved ? (
        <p className="text-ink-muted">These checks were set up in another way and are kept as they are.</p>
      ) : saved.length === 0 ? (
        <p className="text-ink-muted">
          Nothing is checked beyond each field. Add what must be so before {many} are saved, such as an end after its start.
        </p>
      ) : (
        <ul className="divide-y divide-rule border-y border-rule">
          {saved.map((c, n) => (
            <li key={n} className="py-2.5">
              {checkText(c, fields)}
              {c.message !== checkText(c, fields) ? <span className="block text-sm text-ink-muted">People read: {c.message}</span> : null}
              {c.always === true ? (
                <span className="block text-sm text-ink-muted">Other records that would break it are refused.</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing && saved ? (
        <ChecksDialog
          object={object}
          id={id}
          start={saved}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function ChecksDialog({
  object,
  id,
  start,
  onClose,
}: {
  object: string;
  id: string;
  start: readonly Check[];
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const fields = useCheckFields(object);
  const [checks, setChecks] = useState<Check[]>([...start]);
  const many = meta.object(object)?.props.labelPlural ?? object;
  const save = (): void => {
    if (checks.length === 0) {
      if (start.length === 0) onClose();
      else run(`Remove the checks of ${many}`, [{ op: 'removeEntry', id }], onClose);
      return;
    }
    const props = checksModel(checks, { object, name: `Checks of ${many.toLowerCase()}`, on: 'save' }, fields);
    run(`Change the checks of ${many}`, [{ op: 'upsertEntry', entry: { op: 'define', id, type: 'model', props: { ...props } } }], onClose);
  };
  return (
    <SimpleDialog
      open
      wide
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Checks of ${many.toLowerCase()}`}
      description="Each must be so when a record is saved, by a person, a file or a workflow. An empty field passes, unless the check says it is filled in."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !allFinished(checks, fields)} onClick={save}>
            Save checks
          </Button>
        </>
      }
    >
      <CheckList object={object} checks={checks} add="Add a check" onSave onChange={setChecks} />
      {error ? <ErrorNote error={error} /> : null}
      {confirm}
    </SimpleDialog>
  );
}
