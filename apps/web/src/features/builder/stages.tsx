import { Button, Checkbox, FormField, Input, OptionSelect, StatusBadge, cn } from '@ew/ui/components';
import { ArrowDown, ArrowRight, ArrowUp, Plus, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useApply } from '../../shared/metadata/apply';
import { isLocked } from '../../shared/metadata/changes';
import { flowStates, type FieldInfo, type FlowInfo } from '../../shared/metadata/metadata';
import { OptionMark, OptionPill } from '../../shared/ui/option-mark';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { allFinished, CheckList, useCheckFields } from './checks';
import {
  addMove,
  addStage,
  nextFor,
  readStages,
  removeStage,
  saveStages,
  STAGE_COLOURS,
  unreachable,
  type Move,
  type Stage,
} from './domain/stages';
import { Ticks } from './parts';
import { ProofSheet } from './proof-sheet';

/** The stages records of an object move through, and the rules of each move. */
export function Stages({ object }: { object: string }): ReactElement {
  const { meta } = useWorkspace();
  const [editing, setEditing] = useState<{ flow: FlowInfo | undefined; field: FieldInfo | undefined }>();
  const flows = meta.flows(object);
  const fields = meta.allFields(object).filter((f) => f.props.type === 'status');
  const without = fields.filter((f) => !flows.some((x) => (x.props.field ?? 'status') === f.props.key));
  return (
    <Section
      title="Stages"
      actions={
        fields.length === 0 ? (
          <Button
            size="sm"
            onClick={() => {
              setEditing({ flow: undefined, field: undefined });
            }}
          >
            Add stages
          </Button>
        ) : undefined
      }
    >
      {fields.length === 0 ? (
        <p className="text-ink-muted">
          Without stages a record is only there or not. Add them to move records along, such as from asked to booked to gone, and to say who
          may and when.
        </p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {flows.map((flow) => {
          const field = fields.find((f) => f.props.key === (flow.props.field ?? 'status'));
          return (
            <li key={flow.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-rule p-4">
              <ol
                className="flex min-w-0 flex-1 basis-72 flex-wrap items-center gap-1.5"
                aria-label={field?.props.label ?? flow.props.name}
              >
                {flowStates(flow).map((s, n) => (
                  <li key={s.key} className="flex items-center gap-1.5">
                    {n > 0 ? <ArrowRight aria-hidden className="size-3.5 text-ink-faint" /> : null}
                    <OptionPill color={s.color}>{s.label}</OptionPill>
                  </li>
                ))}
              </ol>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditing({ flow, field });
                }}
              >
                Edit stages
              </Button>
            </li>
          );
        })}
        {without.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-rule p-4">
            <span>{f.props.label} has choices but no moves between them, so nobody can change it.</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditing({ flow: undefined, field: f });
              }}
            >
              Set up its stages
            </Button>
          </li>
        ))}
      </ul>
      {editing ? (
        <StageEditor
          object={object}
          flow={editing.flow}
          field={editing.field}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
    </Section>
  );
}

/** Stages for a status field that has only choices: each moves to the next. */
function fromChoices(f: FieldInfo): Stage[] {
  const options = f.props.options ?? [];
  const bare = options.map((o): Stage => ({
    key: o.id,
    label: o.label,
    ...(o.color !== undefined ? { color: o.color } : {}),
    lock: false,
    moves: [],
  }));
  return bare.map((s, n) => {
    const next = bare[n + 1];
    return next ? addMove(s, next.key) : s;
  });
}

function StageEditor({
  object,
  flow,
  field,
  onClose,
}: {
  object: string;
  flow: FlowInfo | undefined;
  field: FieldInfo | undefined;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const fields = useCheckFields(object);
  const [stages, setStages] = useState<Stage[]>(() =>
    !flow && field && (field.props.options ?? []).length > 1 ? fromChoices(field) : readStages(meta, flow),
  );
  const [open, setOpen] = useState(stages[0]?.key);
  const [adding, setAdding] = useState('');
  const key = flow?.props.field ?? field?.props.key;
  const counts = useRead<{ groups?: { value: string | null; count: number }[] }>(
    'records.count',
    { object, groupBy: key },
    { enabled: key !== undefined },
  );
  const inStage = (k: string): number => counts.data?.groups?.find((g) => g.value === k)?.count ?? 0;
  const fixed = flow !== undefined && isLocked(flow, 'states');
  const many = meta.object(object)?.props.labelPlural.toLowerCase() ?? 'records';
  const stage = stages.find((s) => s.key === open);
  const lost = unreachable(stages);
  const change = (k: string, next: Stage): void => {
    setStages((all) => all.map((s) => (s.key === k ? next : s)));
  };
  const shift = (from: number, to: number): void => {
    setStages((all) => {
      const out = [...all];
      const [one] = out.splice(from, 1);
      if (one) out.splice(to, 0, one);
      return out;
    });
  };
  const add = (): void => {
    if (adding.trim() === '') return;
    const next = addStage(stages, adding.trim());
    setStages(next);
    setOpen(next.find((s) => !stages.some((x) => x.key === s.key))?.key);
    setAdding('');
  };
  const ready =
    !fixed && stages.length > 1 && stages.every((s) => s.label.trim() !== '' && s.moves.every((m) => allFinished(m.checks, fields)));
  return (
    <ProofSheet
      title={`Stages of ${many}`}
      description={
        fixed
          ? 'These stages belong to a module, which does not let them be changed here.'
          : 'New records start in the first stage. A stage with no way out is where records end.'
      }
      proofName="How they connect"
      onClose={onClose}
      proof={<Connections stages={stages} open={open} onOpen={setOpen} />}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !ready}
            onClick={() => {
              run(`Change the stages of ${many}`, saveStages(meta, object, stages, { flow, field }), onClose);
            }}
          >
            Save stages
          </Button>
        </>
      }
    >
      <ol className="divide-y divide-rule rounded-xl border border-rule" aria-label="Stages, first to last">
        {stages.map((s, n) => (
          <li key={s.key} className={cn('flex items-center gap-1 py-1 pr-1 pl-3', s.key === open && 'bg-row-open')}>
            <OptionMark color={s.color} />
            <button
              type="button"
              aria-expanded={s.key === open}
              className="touch min-w-0 flex-1 truncate px-2 py-1.5 text-left font-medium"
              onClick={() => {
                setOpen(s.key);
              }}
            >
              {s.label || 'No name'}
              {n === 0 ? <span className="ml-2 text-sm font-normal text-ink-muted">starts here</span> : null}
              {s.moves.length === 0 ? <span className="ml-2 text-sm font-normal text-ink-muted">ends here</span> : null}
            </button>
            {inStage(s.key) > 0 ? <StatusBadge>{inStage(s.key).toLocaleString()}</StatusBadge> : null}
            <Button
              variant="ghost"
              size="icon"
              disabled={n === 0 || fixed}
              aria-label={`Move ${s.label} up`}
              onClick={() => {
                shift(n, n - 1);
              }}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={n === stages.length - 1 || fixed}
              aria-label={`Move ${s.label} down`}
              onClick={() => {
                shift(n, n + 1);
              }}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={stages.length <= 2 || inStage(s.key) > 0 || fixed}
              aria-label={inStage(s.key) > 0 ? `${s.label} holds ${many}, so it stays` : `Remove ${s.label}`}
              onClick={() => {
                setStages(removeStage(stages, s.key));
                if (open === s.key) setOpen(stages.find((x) => x.key !== s.key)?.key);
              }}
            >
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ol>
      {fixed ? null : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            aria-label="Name of a new stage"
            placeholder="New stage"
            value={adding}
            onChange={(e) => {
              setAdding(e.target.value);
            }}
          />
          <Button type="submit" variant="outline" disabled={adding.trim() === ''}>
            <Plus aria-hidden />
            Add
          </Button>
        </form>
      )}
      {lost.length > 0 ? (
        <p className="text-sm text-destructive">
          Nothing leads to {lost.join(' and ')}. Add a move to {lost.length === 1 ? 'it' : 'them'} from another stage.
        </p>
      ) : null}
      {stage && !fixed ? (
        <StageForm
          key={stage.key}
          object={object}
          stage={stage}
          stages={stages}
          many={many}
          onChange={(next) => {
            change(stage.key, next);
          }}
        />
      ) : null}
      {error ? <ErrorNote error={error} /> : null}
      {confirm}
    </ProofSheet>
  );
}

function StageForm({
  object,
  stage: s,
  stages,
  many,
  onChange,
}: {
  object: string;
  stage: Stage;
  stages: readonly Stage[];
  many: string;
  onChange: (s: Stage) => void;
}): ReactElement {
  const next = nextFor(stages, s);
  return (
    <section aria-label={`Stage ${s.label}`} className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              value={s.label}
              onChange={(e) => {
                onChange({ ...s, label: e.target.value });
              }}
            />
          )}
        </FormField>
        <FormField label="Colour">
          {(p) => (
            <OptionSelect
              {...p}
              value={s.color ?? 'gray'}
              options={STAGE_COLOURS.map((c) => ({ value: c.value, label: c.label }))}
              onValueChange={(color) => {
                onChange({ ...s, color });
              }}
            />
          )}
        </FormField>
      </div>
      <label className="flex items-start gap-2">
        <Checkbox
          className="mt-0.5"
          checked={s.lock}
          onCheckedChange={(v) => {
            onChange({ ...s, lock: v === true });
          }}
        />
        <span>
          Lock {many} here
          <span className="block text-sm text-ink-muted">
            They and their lines cannot be changed or deleted, except fields that say so.
          </span>
        </span>
      </label>
      <div>
        <h3 className="mb-2 font-medium">From {s.label || 'here'} they can go to</h3>
        <div className="flex flex-col gap-3">
          {s.moves.map((m) => (
            <MoveForm
              key={m.event}
              object={object}
              move={m}
              to={stages.find((x) => x.key === m.target)?.label ?? m.target}
              onChange={(x) => {
                onChange({ ...s, moves: s.moves.map((y) => (y.event === m.event ? x : y)) });
              }}
              onRemove={() => {
                onChange({ ...s, moves: s.moves.filter((y) => y.event !== m.event) });
              }}
            />
          ))}
          {next.length > 0 ? (
            <div className="w-64 max-w-full">
              <OptionSelect
                aria-label="Add a move to"
                placeholder="Add a move to"
                value={undefined}
                options={next.map((x) => ({ value: x.key, label: x.label }))}
                onValueChange={(target) => {
                  onChange(addMove(s, target));
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function MoveForm({
  object,
  move: m,
  to,
  onChange,
  onRemove,
}: {
  object: string;
  move: Move;
  to: string;
  onChange: (m: Move) => void;
  onRemove: () => void;
}): ReactElement {
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-rule p-3.5">
      <legend className="sr-only">Move to {to}</legend>
      <div className="flex items-center gap-2">
        <ArrowRight aria-hidden className="size-4 shrink-0 text-ink-muted" />
        <span className="min-w-0 flex-1 truncate font-medium">{to}</span>
        <Button variant="ghost" size="icon" aria-label={`Remove the move to ${to}`} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      </div>
      <FormField label="Button">
        {(p) => (
          <Input
            {...p}
            placeholder={to}
            value={m.label}
            onChange={(e) => {
              onChange({ ...m, label: e.target.value });
            }}
          />
        )}
      </FormField>
      <div>
        <p className="mb-1.5 text-sm font-medium">Who may</p>
        <Ticks
          choices={(roles.data ?? []).map((r) => ({ value: r.key, label: r.label }))}
          chosen={m.roles}
          onChange={(chosen) => {
            onChange({ ...m, roles: chosen });
          }}
        />
        {m.roles.length === 0 ? (
          <p className="mt-1.5 text-sm text-ink-muted">Nobody is ticked, so everybody who may edit the record.</p>
        ) : null}
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium">Only when</p>
        {m.guard !== undefined ? (
          <p className="text-sm text-ink-muted">A condition that was set up in another way, kept as it is.</p>
        ) : (
          <CheckList
            object={object}
            checks={m.checks}
            add="Add a condition"
            onChange={(checks) => {
              onChange({ ...m, checks });
            }}
          />
        )}
      </div>
    </fieldset>
  );
}

/** Each stage with where it leads, so that a loop or a dead end is seen at once. */
function Connections({
  stages,
  open,
  onOpen,
}: {
  stages: readonly Stage[];
  open: string | undefined;
  onOpen: (key: string) => void;
}): ReactElement {
  return (
    <ol className="flex w-full max-w-md flex-col gap-3">
      {stages.map((s) => (
        <li key={s.key}>
          <button
            type="button"
            className={cn(
              'w-full rounded-xl border bg-paper p-4 text-left transition-colors hover:border-ink/30',
              s.key === open ? 'border-primary-line' : 'border-rule',
            )}
            onClick={() => {
              onOpen(s.key);
            }}
          >
            <span className="flex flex-wrap items-center gap-2">
              <OptionPill color={s.color}>{s.label || 'No name'}</OptionPill>
              {s.lock ? <span className="text-sm text-ink-muted">locked</span> : null}
            </span>
            {s.moves.length === 0 ? (
              <span className="mt-2 block text-sm text-ink-muted">Records end here.</span>
            ) : (
              <span className="mt-2.5 flex flex-col gap-1.5">
                {s.moves.map((m) => {
                  const to = stages.find((x) => x.key === m.target)?.label ?? m.target;
                  const rules = m.checks.length + (m.guard !== undefined ? 1 : 0);
                  return (
                    <span key={m.event} className="flex items-baseline gap-2 text-sm">
                      <ArrowRight aria-hidden className="size-3.5 shrink-0 self-center text-ink-faint" />
                      <span className="text-ink">{m.label.trim() !== '' && m.label !== to ? `${m.label}, to ${to}` : to}</span>
                      <span className="text-ink-muted">
                        {[
                          rules > 0 ? `${String(rules)} condition${rules === 1 ? '' : 's'}` : '',
                          m.roles.length > 0 ? `${String(m.roles.length)} role${m.roles.length === 1 ? '' : 's'}` : '',
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </span>
                  );
                })}
              </span>
            )}
          </button>
        </li>
      ))}
    </ol>
  );
}
