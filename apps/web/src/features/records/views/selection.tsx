import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  OptionSelect,
  Progress,
  SimpleDialog,
  notify,
} from '@ew/ui/components';
import { ChevronDown } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { describeError } from '../../../shared/api/client';
import { OptionMark } from '../../../shared/ui/option-mark';
import { useSession } from '../../../shared/workspace/session';
import { useRefresh, useWorkspace } from '../../../shared/workspace/workspace';
import { isFileField } from '../../../shared/format/files';
import { filledByPlatform, type FieldInfo, type WorkflowInfo } from '../../../shared/metadata/metadata';
import { fromDraft, toDraft, type Draft, type RecordJson } from '../../../shared/format/values';
import { FieldInput } from '../fields/field-input';
import type { ApiFilter } from './view-model';

/** What the server takes in one call. */
const PART = 100;
const PAGE = 500;

/** The query behind a list, to reach the records that are not loaded yet. */
export interface Matching {
  readonly filter?: readonly ApiFilter[];
  readonly search?: string;
}
interface Refused {
  readonly id: string;
  readonly title: string;
  readonly message: string;
}
interface Work {
  readonly doing: string;
  readonly done: number;
  readonly of: number;
}
type Change = { readonly set: Record<string, unknown> } | { readonly moveTo: { readonly field: string; readonly stage: string } };

/** What can be done with the records chosen in a list: change a field, move them to a stage, delete them. */
export function SelectionBar({
  object,
  selected,
  allLoaded,
  total,
  matching,
  onClear,
}: {
  object: string;
  selected: ReadonlySet<string>;
  /** Every record on screen is chosen, so all that match can be offered. */
  allLoaded: boolean;
  total: number | undefined;
  matching: Matching;
  onClear: () => void;
}): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const { api } = useSession();
  const refresh = useRefresh();
  // All that match holds for this choice and this query only: a new filter must not widen it unseen.
  const now = JSON.stringify([matching, selected.size]);
  const [allOf, setAllOf] = useState<string>();
  const everything = allOf === now && selected.size > 0;
  const [asking, setAsking] = useState<'change' | 'delete'>();
  const [work, setWork] = useState<Work>();
  const [refused, setRefused] = useState<readonly Refused[]>([]);

  const o = meta.object(object)?.props;
  const count = everything ? (total ?? selected.size) : selected.size;
  const noun = (n: number): string => (n === 1 ? o?.labelSingular : o?.labelPlural)?.toLowerCase() ?? 'records';
  const calculated = meta.calculatedFields(object);
  const fields = meta
    .fields(object)
    .filter(
      (f) =>
        !filledByPlatform(f.props) &&
        f.props.type !== 'status' &&
        !isFileField(f.props) &&
        f.props.unique !== true &&
        !calculated.has(f.props.key),
    );
  const stages = meta.fields(object).filter((f) => f.props.type === 'status' && (f.props.options?.length ?? 0) > 0);

  const chosen = async (): Promise<string[]> => {
    if (!everything) return [...selected];
    const ids: string[] = [];
    let after: string | undefined;
    do {
      const page = await api.command<{ records: RecordJson[]; next?: string }>(ws, 'records.list', {
        object,
        ...matching,
        limit: PAGE,
        ...(after !== undefined ? { after } : {}),
      });
      ids.push(...page.records.map((r) => r.id));
      after = page.next;
    } while (after !== undefined);
    return ids;
  };
  const run = async (doing: string, did: string, command: string, more: { change?: Change }): Promise<void> => {
    setAsking(undefined);
    setWork({ doing, done: 0, of: count });
    const failed: Refused[] = [];
    let changed = 0;
    try {
      const ids = await chosen();
      for (let at = 0; at < ids.length; at += PART) {
        const part = ids.slice(at, at + PART);
        const out = await api.command<{ changed: number; refused: Refused[] }>(ws, command, { object, ids: part, ...more });
        changed += out.changed;
        failed.push(...out.refused);
        setWork({ doing, done: at + part.length, of: ids.length });
      }
      if (changed > 0) notify({ tone: 'settled', message: `${changed.toLocaleString()} ${noun(changed)} ${did}` });
      onClear();
    } catch (e) {
      notify({
        tone: 'refused',
        message: `${changed > 0 ? `${changed.toLocaleString()} ${did}, then it stopped. ` : ''}${describeError(e)}`,
      });
    } finally {
      setWork(undefined);
      setRefused(failed);
      refresh();
    }
  };
  const workflows = meta
    .workflows()
    .filter((w) => w.props.enabled !== false && w.props.trigger.type === 'manual' && w.props.trigger.object === object);
  /** Run a workflow on them: once for each, or once for all when it is made for many. It goes on by itself; its runs say how it went. */
  const runWorkflow = async (w: WorkflowInfo): Promise<void> => {
    const together = w.props.trigger.type === 'manual' && w.props.trigger.many === true;
    if (together && count > PART) {
      notify({ tone: 'refused', message: `${w.props.name} takes at most ${String(PART)} at once. Choose fewer ${noun(2)}.` });
      return;
    }
    setWork({ doing: `Starting ${w.props.name} on`, done: 0, of: count });
    let started = 0;
    try {
      const ids = await chosen();
      for (let at = 0; at < ids.length; at += PART) {
        const part = ids.slice(at, at + PART);
        await api.command(ws, 'workflows.start', { workflow: w.id, recordIds: part });
        started += part.length;
        setWork({ doing: `Starting ${w.props.name} on`, done: started, of: ids.length });
      }
      notify({ tone: 'settled', message: `${w.props.name} started on ${started.toLocaleString()} ${noun(started)}` });
      onClear();
    } catch (e) {
      notify({
        tone: 'refused',
        message: `${started > 0 ? `Started on ${started.toLocaleString()} ${noun(started)}, then it stopped. ` : ''}${describeError(e)}`,
      });
    } finally {
      setWork(undefined);
      refresh();
    }
  };
  const change = (doing: string, did: string, c: Change): void => void run(doing, did, 'records.changeMany', { change: c });

  return (
    <>
      {selected.size > 0 || work !== undefined ? (
        <div
          className="flex flex-wrap items-center gap-2 border-b bg-accent/60 px-6 py-1.5 text-sm"
          role="region"
          aria-label="Chosen records"
        >
          {work ? (
            <div className="flex h-8 w-full max-w-md items-center gap-3" role="status">
              <span className="shrink-0 tabular-nums">
                {work.doing} {work.done.toLocaleString()} of {work.of.toLocaleString()}
              </span>
              <Progress value={work.of === 0 ? 0 : (work.done / work.of) * 100} aria-label={work.doing} />
            </div>
          ) : (
            <>
              <span className="tabular-nums">{count.toLocaleString()} selected</span>
              {!everything && allLoaded && total !== undefined && total > selected.size ? (
                <Button
                  size="sm"
                  variant="link"
                  onClick={() => {
                    setAllOf(now);
                  }}
                >
                  Select all {total.toLocaleString()} that match
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={fields.length === 0}
                onClick={() => {
                  setAsking('change');
                }}
              >
                Change a field
              </Button>
              {workflows.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline">
                      Run a workflow
                      <ChevronDown aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {workflows.map((w) => (
                      <DropdownMenuItem
                        key={w.id}
                        onSelect={() => {
                          void runWorkflow(w);
                        }}
                      >
                        {w.props.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              {stages.map((f) => (
                <DropdownMenu key={f.id}>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline">
                      {stages.length === 1 ? 'Move to' : f.props.label}
                      <ChevronDown aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {(f.props.options ?? []).map((s) => (
                      <DropdownMenuItem
                        key={s.id}
                        onSelect={() => {
                          change('Moving', `moved to ${s.label}`, { moveTo: { field: f.props.key, stage: s.id } });
                        }}
                      >
                        <OptionMark color={s.color} />
                        {s.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
              <Button
                size="sm"
                variant="outline"
                className="text-refused"
                onClick={() => {
                  setAsking('delete');
                }}
              >
                Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={onClear}>
                Clear selection
              </Button>
            </>
          )}
        </div>
      ) : null}
      {asking === 'change' ? (
        <ChangeDialog
          fields={fields}
          title={`Change ${count.toLocaleString()} ${noun(count)}`}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={(values) => {
            change('Changing', 'changed', { set: values });
          }}
        />
      ) : null}
      <AlertDialog
        open={asking === 'delete'}
        onOpenChange={(v) => {
          if (!v) setAsking(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {count.toLocaleString()} {noun(count)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They disappear from lists and searches. You can bring them back one by one from Recently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void run('Deleting', 'deleted', 'records.deleteMany', {})}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SimpleDialog
        open={refused.length > 0}
        onOpenChange={(v) => {
          if (!v) setRefused([]);
        }}
        title={`${refused.length.toLocaleString()} ${noun(refused.length)} stayed as ${refused.length === 1 ? 'it was' : 'they were'}`}
        actions={
          <Button
            onClick={() => {
              setRefused([]);
            }}
          >
            Close
          </Button>
        }
      >
        <ul className="flex max-h-80 flex-col divide-y divide-hairline overflow-y-auto text-sm">
          {refused.slice(0, PART).map((r) => (
            <li key={r.id} className="py-2">
              <p className="font-medium">{r.title === '' ? 'Untitled' : r.title}</p>
              <p className="text-ink-muted">{r.message}</p>
            </li>
          ))}
        </ul>
        {refused.length > PART ? <p className="pt-2 text-sm text-ink-muted">And {(refused.length - PART).toLocaleString()} more.</p> : null}
      </SimpleDialog>
    </>
  );
}

function ChangeDialog({
  fields,
  title,
  onClose,
  onSave,
}: {
  fields: readonly FieldInfo[];
  title: string;
  onClose: () => void;
  onSave: (values: Record<string, unknown>) => void;
}): ReactElement {
  const [key, setKey] = useState('');
  const field = fields.find((f) => f.props.key === key);
  const [draft, setDraft] = useState<Draft>('');
  const [error, setError] = useState<string>();
  const save = (): void => {
    if (!field) return;
    const parsed = fromDraft(field.props, draft);
    if (parsed.ok) onSave({ [field.props.key]: parsed.value });
    else setError(parsed.error);
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      title={title}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!field} onClick={save}>
            Change
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Field">
          {(p) => (
            <OptionSelect
              {...p}
              placeholder="Choose"
              value={key}
              options={fields.map((f) => ({ value: f.props.key, label: f.props.label }))}
              onValueChange={(v) => {
                const next = fields.find((f) => f.props.key === v);
                setKey(v);
                setDraft(next ? toDraft(next.props, null) : '');
                setError(undefined);
              }}
            />
          )}
        </FormField>
        {field ? (
          <FormField
            label="New value"
            error={error}
            hint={field.props.required === true || field.props.type === 'boolean' ? undefined : 'Leave it empty to clear the field.'}
          >
            {(p) => (
              <FieldInput
                field={field}
                value={draft}
                control={p}
                onChange={(d) => {
                  setDraft(d);
                  setError(undefined);
                }}
              />
            )}
          </FormField>
        ) : null}
      </div>
    </SimpleDialog>
  );
}
