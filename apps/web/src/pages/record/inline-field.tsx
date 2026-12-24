import { cn, Hint, Switch } from '@ew/ui/components';
import { Lock, Pencil } from 'lucide-react';
import { useId, useState, type ReactElement, type KeyboardEvent } from 'react';
import { useWorkspace } from '../../app/workspace';
import { pictureKind } from '../../domain/layout';
import type { FieldInfo } from '../../domain/metadata';
import { displayValue, fromDraft, toDraft, type Draft } from '../../domain/values';
import { LinkChip, OptionPill } from '../../views/option-mark';
import { FieldInput } from '../field-input';
import { useRelationTitles } from '../records';

/** Field types whose control saves as soon as a choice is made. */
const SAVES_ON_CHOICE: ReadonlySet<string> = new Set(['boolean', 'select', 'relation']);

/**
 * One field of a record, edited where it is shown: click (or Enter) to change it, Enter saves,
 * Escape puts it back. A failed save keeps what was typed and says why. Calculated and read-only
 * fields only show their value.
 */
export function InlineField({
  field,
  value,
  editable,
  calculated,
  onSave,
  compact,
}: {
  field: FieldInfo;
  value: unknown;
  editable: boolean;
  calculated?: boolean;
  onSave: (key: string, value: unknown) => Promise<string | undefined>;
  compact?: boolean;
}): ReactElement {
  const f = field.props;
  const { meta, settings } = useWorkspace();
  const titles = useRelationTitles(f.type === 'relation' ? [field] : [], [{ [f.key]: value }]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => toDraft(f, value));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const id = useId();
  const text = displayValue(f, value, { timeZone: settings.timeZone, relationTitle: titles });
  const canEdit = editable && calculated !== true && f.readOnly !== true;

  const open = (): void => {
    if (!canEdit) return;
    setDraft(toDraft(f, value));
    setError(undefined);
    setEditing(true);
  };
  const commit = async (d: Draft = draft): Promise<void> => {
    const parsed = fromDraft(f, d);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (JSON.stringify(parsed.value ?? null) === JSON.stringify(value ?? null)) {
      setEditing(false);
      return;
    }
    setBusy(true);
    const problem = await onSave(f.key, parsed.value);
    setBusy(false);
    if (problem === undefined) {
      setEditing(false);
      setError(undefined);
    } else setError(problem);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setEditing(false);
      setError(undefined);
    } else if (e.key === 'Enter' && (f.type !== 'longText' || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void commit();
    }
  };

  const shown = (() => {
    if (text === '') return <span className="text-ink-faint">{canEdit ? 'Add' : 'Empty'}</span>;
    if ((f.type === 'select' || f.type === 'status') && typeof value === 'string')
      return <OptionPill color={f.options?.find((o) => o.id === value)?.color}>{text}</OptionPill>;
    if (f.type === 'relation') return <LinkChip picture={pictureKind(meta, f.target ?? '')}>{text}</LinkChip>;
    if (f.type === 'money' || f.type === 'integer' || f.type === 'decimal') return <span className="ew-figures font-medium">{text}</span>;
    if (f.type === 'url' && typeof value === 'string')
      return (
        <a
          href={value}
          target="_blank"
          rel="noreferrer"
          className="text-thread underline-offset-2 hover:underline"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {text}
        </a>
      );
    return <span className={f.type === 'longText' ? 'whitespace-pre-line' : ''}>{text}</span>;
  })();

  return (
    <div
      className={cn(
        'grid items-center gap-x-0 rounded-[9px] transition-colors',
        compact === true ? 'grid-cols-[120px_minmax(0,1fr)]' : 'grid-cols-[116px_minmax(0,1fr)]',
        editing ? 'bg-sunken px-2.5 py-1.5' : 'px-2.5 py-1.5 hover:bg-sunken',
      )}
    >
      <label htmlFor={id} className="truncate pr-2 text-ink-muted">
        {f.label}
        {f.required === true ? <span className="sr-only"> (required)</span> : null}
      </label>
      {f.type === 'boolean' && canEdit ? (
        // Yes or no is flipped where it is, and saved at once.
        <div className="flex min-h-7 min-w-0 flex-col gap-1 justify-center">
          <span className="flex items-center gap-2">
            <Switch
              id={id}
              checked={value === true}
              disabled={busy}
              onCheckedChange={(v) => {
                void commit(v);
              }}
            />
            <span className="text-ink-muted">{value === true ? 'Yes' : 'No'}</span>
          </span>
          {error !== undefined ? (
            <p role="alert" className="text-sm text-refused">
              {error}
            </p>
          ) : null}
        </div>
      ) : editing ? (
        <div className="flex min-w-0 flex-col gap-1.5" onKeyDown={keys}>
          <FieldInput
            field={field}
            value={draft}
            control={{
              id,
              'aria-label': f.label,
              ...(error !== undefined ? { 'aria-invalid': true, 'aria-describedby': `${id}-err` } : {}),
            }}
            {...(busy ? { disabled: true } : {})}
            onChange={(d) => {
              setDraft(d);
              setError(undefined);
              if (SAVES_ON_CHOICE.has(f.type)) void commit(d);
            }}
          />
          {error !== undefined ? (
            <p id={`${id}-err`} role="alert" className="text-sm text-refused">
              {error}
            </p>
          ) : null}
          {!SAVES_ON_CHOICE.has(f.type) ? (
            <p className="text-xs text-ink-faint">{f.type === 'longText' ? 'Ctrl Enter saves' : 'Enter saves'}, Esc cancels</p>
          ) : null}
        </div>
      ) : canEdit ? (
        <button
          id={id}
          type="button"
          onClick={open}
          aria-label={`${f.label}: ${text || 'empty'}. Change it`}
          className="group/field flex min-h-[22px] min-w-0 cursor-text items-center justify-between gap-2 text-left text-ink pointer-coarse:min-h-9"
        >
          <span className="min-w-0 truncate">{shown}</span>
          <Pencil
            aria-hidden
            className="size-3.5 shrink-0 text-ink-faint opacity-0 group-hover/field:opacity-100 group-focus-visible/field:opacity-100"
          />
        </button>
      ) : (
        <div id={id} className="-mx-1.5 flex min-h-7 min-w-0 items-center justify-between gap-2 px-1.5 text-ink">
          <span className="min-w-0 truncate">{shown}</span>
          {calculated === true ? (
            <Hint content="Calculated from other values">
              <span
                tabIndex={0}
                className="grid size-5 shrink-0 place-items-center rounded text-ink-faint focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Lock aria-hidden className="size-3" />
                <span className="sr-only">Calculated</span>
              </span>
            </Hint>
          ) : null}
        </div>
      )}
    </div>
  );
}
