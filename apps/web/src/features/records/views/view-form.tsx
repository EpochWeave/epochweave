import {
  Button,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  FormField,
  Input,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SimpleDialog,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@ew/ui/components';
import { Link } from 'react-router';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { calendarFields, forKind, groupableFields, isComplete, type KindChoice, type ViewKind } from './view-model';
import { describeError } from '../../../shared/api/client';
import { CalendarDays, Plus, SquareKanban, Table2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useWorkspace } from '../../../shared/workspace/workspace';

export function SaveAsDialog({
  canManage,
  initialName,
  onClose,
  onSave,
}: {
  canManage: boolean;
  initialName: string;
  onClose: () => void;
  onSave: (name: string, visibility: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [name, setName] = useState(initialName);
  const [visibility, setVisibility] = useState<'personal' | 'workspace'>('personal');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(name.trim(), visibility);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Save as a new view"
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || name.trim() === ''} onClick={() => void submit()}>
            Save view
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Who sees it" hint={canManage ? undefined : 'Views for everyone need the “Save views for everyone” ability.'}>
          {(p) => (
            <OptionSelect
              {...p}
              value={visibility}
              onValueChange={(v) => {
                setVisibility(v === 'workspace' ? 'workspace' : 'personal');
              }}
              options={[
                { value: 'personal', label: 'Only me' },
                ...(canManage ? [{ value: 'workspace', label: 'Everyone in the workspace' }] : []),
              ]}
            />
          )}
        </FormField>
        {error !== undefined ? (
          <p role="alert" className="text-sm text-destructive">
            {describeError(error)}
          </p>
        ) : null}
      </div>
    </SimpleDialog>
  );
}

/** One of the dates of a calendar view, picked in its menu. */
export function DateChoice({
  label,
  none,
  fields,
  value,
  onChange,
}: {
  label: string;
  /** Offered when the view works without it. */
  none?: string;
  fields: readonly FieldInfo[];
  value: string | undefined;
  onChange: (field: string | undefined) => void;
}): ReactElement {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={value ?? ''}
          onValueChange={(v) => {
            onChange(v === '' ? undefined : v);
          }}
        >
          {none !== undefined ? <DropdownMenuRadioItem value="">{none}</DropdownMenuRadioItem> : null}
          {fields.map((f) => (
            <DropdownMenuRadioItem key={f.id} value={f.props.key}>
              {f.props.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export const GROUP_LABEL: Readonly<Record<ViewKind, string>> = { table: 'Group by', kanban: 'Columns from', calendar: 'Coloured by' };

/** Field types that have no order. */
export const UNSORTED: ReadonlySet<string> = new Set(['multiSelect', 'json', 'file', 'image']);

const VIEW_KINDS = ['table', 'kanban', 'calendar'] as const satisfies readonly ViewKind[];

const KIND_ICON = { table: Table2, kanban: SquareKanban, calendar: CalendarDays } as const;

const KIND_LABEL: Readonly<Record<ViewKind, string>> = { table: 'Table', kanban: 'Board', calendar: 'Calendar' };

const KIND_HINT: Readonly<Record<ViewKind, string>> = {
  table: 'Table: rows and columns',
  kanban: 'Board: a column per stage or choice',
  calendar: 'Calendar: records on their dates',
};

export function KindIcon({ kind, className }: { kind: ViewKind; className?: string }): ReactElement {
  const Icon = KIND_ICON[kind];
  return <Icon aria-hidden className={className ?? 'size-4 shrink-0'} strokeWidth={1.8} />;
}

/** The + after the tabs: a new view with its name, kind and who sees it, in the same panel. */
export function NewView({
  object,
  canManage,
  onSave,
}: {
  object: string;
  canManage: boolean;
  onSave: (name: string, choice: KindChoice, visibility: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Add view" className="mb-1.5 text-ink-muted">
          <Plus aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-0">
        <ViewForm
          title="New view"
          initialName=""
          object={object}
          initial={{ kind: 'table' }}
          canManage={canManage}
          onCancel={() => {
            setOpen(false);
          }}
          onSave={async (name, choice, visibility) => {
            await onSave(name, choice, visibility ?? 'personal');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A view's name, how it is shown with the fields that needs, and for a new view who sees it. */
export function ViewForm({
  title,
  object,
  initialName,
  initial,
  nameLocked,
  canManage,
  onCancel,
  onSave,
}: {
  title: string;
  object: string;
  initialName: string;
  initial: KindChoice;
  /** The name is not yours to change: only how it is shown applies, to what you see until you save it. */
  nameLocked?: boolean;
  /** Given for a new view: whether you may also save it for everyone. */
  canManage?: boolean;
  onCancel: () => void;
  onSave: (name: string, choice: KindChoice, visibility?: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [name, setName] = useState(initialName);
  const { meta } = useWorkspace();
  const [choice, setChoice] = useState<KindChoice>(initial);
  const [visibility, setVisibility] = useState<'personal' | 'workspace'>('personal');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    if (name.trim() === '' || !isComplete(choice)) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(name.trim(), choice, canManage !== undefined ? visibility : undefined);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3.5 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="font-semibold text-ink">{title}</p>
      <FormField label="Name" hint={nameLocked === true ? 'Only people who manage views can rename this view.' : undefined}>
        {(p) => (
          <Input
            {...p}
            autoFocus={nameLocked !== true}
            disabled={nameLocked === true}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        )}
      </FormField>
      <div className="flex flex-col gap-3 rounded-xl border border-rule p-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">
            <span className="text-ink-muted">Shown as</span> <span className="font-medium text-ink">{KIND_LABEL[choice.kind]}</span>
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            aria-label="Shown as"
            value={choice.kind}
            onValueChange={(v) => {
              const kind = VIEW_KINDS.find((k) => k === v);
              if (kind !== undefined) setChoice(forKind(meta, object, kind, choice));
            }}
          >
            {VIEW_KINDS.map((k) => (
              <Tooltip key={k}>
                <TooltipTrigger asChild>
                  {/* The tooltip's own data-state would hide which one is on, so the choice is read from aria-checked. */}
                  <ToggleGroupItem
                    value={k}
                    aria-label={KIND_LABEL[k]}
                    className="w-10 aria-checked:bg-primary aria-checked:text-primary-ink pointer-coarse:h-10 pointer-coarse:w-12"
                  >
                    <KindIcon kind={k} />
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>{KIND_HINT[k]}</TooltipContent>
              </Tooltip>
            ))}
          </ToggleGroup>
        </div>
        <KindFields object={object} choice={choice} onChange={setChoice} />
        {nameLocked === true ? (
          <p className="text-xs text-ink-muted">This changes what you see; save it as a new view to keep it.</p>
        ) : null}
      </div>
      {canManage === true ? (
        <div role="radiogroup" aria-label="Who sees it" className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Who sees it</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['personal', 'workspace'] as const).map((w) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={visibility === w}
                onClick={() => {
                  setVisibility(w);
                }}
                className={`h-9 rounded-[9px] border font-medium transition-colors ${visibility === w ? 'border-primary bg-primary text-primary-ink' : 'border-rule bg-paper text-ink hover:bg-sunken'}`}
              >
                {w === 'personal' ? 'Only me' : 'Everyone'}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {error !== undefined ? (
        <p role="alert" className="text-sm text-refused">
          {describeError(error)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || name.trim() === '' || !isComplete(choice)}>
          {nameLocked === true ? 'Apply' : 'Save view'}
        </Button>
      </div>
    </form>
  );
}

const NO_FIELD = 'none';

/** The fields a board or a calendar is drawn from, or what to add when there is none. */
function KindFields({
  object,
  choice,
  onChange,
}: {
  object: string;
  choice: KindChoice;
  onChange: (c: KindChoice) => void;
}): ReactElement | null {
  const { id: ws, meta, can } = useWorkspace();
  const many = meta.object(object)?.props.labelPlural ?? 'Records';
  const pick = (
    label: string,
    fields: readonly FieldInfo[],
    value: string | undefined,
    set: (field: string | undefined) => void,
    none?: string,
  ): ReactElement => (
    <FormField label={label}>
      {(p) => (
        <OptionSelect
          {...p}
          value={value ?? (none !== undefined ? NO_FIELD : undefined)}
          placeholder="Choose a field"
          options={[
            ...(none !== undefined ? [{ value: NO_FIELD, label: none }] : []),
            ...fields.map((f) => ({ value: f.props.key, label: f.props.label })),
          ]}
          onValueChange={(v) => {
            set(v === NO_FIELD ? undefined : v);
          }}
        />
      )}
    </FormField>
  );
  const missing = (needs: string): ReactElement => (
    <p className="text-sm text-ink-muted">
      {many} have no {needs} field.{' '}
      {can('manageMetadata') ? (
        <Link className="font-medium text-thread underline-offset-4 hover:underline" to={`/w/${ws}/builder/${object}`}>
          Add one in the Builder
        </Link>
      ) : (
        'Ask whoever sets up this workspace to add one.'
      )}
    </p>
  );
  const choices = groupableFields(meta, object);
  if (choice.kind === 'kanban') {
    if (choices.length === 0) return missing('stage or choice');
    const columns = meta.field(object, choice.groupBy ?? '')?.props.options ?? [];
    return (
      <div className="flex flex-col gap-2">
        {pick('Columns from', choices, choice.groupBy, (groupBy) => {
          onChange({ ...choice, groupBy });
        })}
        {columns.length > 0 ? <p className="text-xs text-ink-muted">{columns.map((o) => o.label).join(', ')}</p> : null}
      </div>
    );
  }
  if (choice.kind === 'calendar') {
    const dates = calendarFields(meta, object);
    if (dates.length === 0) return missing('date');
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          {pick('Starts on', dates, choice.dateField, (dateField) => {
            onChange({ ...choice, dateField, endField: choice.endField === dateField ? undefined : choice.endField });
          })}
          {pick(
            'Ends on',
            dates.filter((f) => f.props.key !== choice.dateField),
            choice.endField,
            (endField) => {
              onChange({ ...choice, endField });
            },
            'The same day',
          )}
        </div>
        {choices.length > 0
          ? pick(
              'Coloured by',
              choices,
              choice.groupBy,
              (groupBy) => {
                onChange({ ...choice, groupBy });
              },
              'Nothing',
            )
          : null}
      </div>
    );
  }
  return null;
}
