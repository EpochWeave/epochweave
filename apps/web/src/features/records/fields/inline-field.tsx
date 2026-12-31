import { cn, Hint, Switch } from '@ew/ui/components';
import { Lock, Pencil } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { pictureKind } from '../../../shared/metadata/layout';
import { filesOf, isFileField, type FilesDraft } from '../../../shared/format/files';
import { filledByPlatform, type FieldInfo } from '../../../shared/metadata/metadata';
import { displayValue, fromDraft, toDraft, type Draft } from '../../../shared/format/values';
import { LinkChip, OptionPill } from '../../../shared/ui/option-mark';
import { FieldInput } from './field-input';
import { useRelationTitles } from '../views/relation-titles';
import { useRecordRights } from '../page/use-record';
import { SaveHint } from './save-hint';
import { FileInput, FilesShown } from './files';

/** Field types whose control saves as soon as a choice is made. */
const SAVES_ON_CHOICE: ReadonlySet<string> = new Set(['boolean', 'select', 'relation', 'person']);

interface InlineFieldProps {
  readonly field: FieldInfo;
  readonly record: string;
  readonly value: unknown;
  readonly editable: boolean;
  readonly calculated?: boolean;
  readonly onSave: (key: string, value: unknown) => Promise<string | undefined>;
  readonly compact?: boolean;
}

/**
 * One field of a record, edited where it is shown: click (or Enter) to change it. Enter saves, and so does
 * going elsewhere, so nothing typed is lost; Escape puts it back. A failed save keeps what was typed and says why. Calculated and read-only
 * fields only show their value.
 */
export function InlineField(props: InlineFieldProps): ReactElement {
  return isFileField(props.field.props) ? <InlineFiles {...props} /> : <InlineValue {...props} />;
}

/** Files are added and removed where they are shown, and each change is saved at once. */
function InlineFiles({ field, record, value, editable, onSave }: InlineFieldProps): ReactElement {
  const f = field.props;
  const id = useId();
  const [draft, setDraft] = useState<FilesDraft>({ files: filesOf(value), waiting: 0 });
  const [error, setError] = useState<string>();
  // Saves go one after the other, so none is lost when several photos arrive together.
  const saves = useRef(Promise.resolve());
  const pending = useRef(0);
  const shown = useRef(draft.files);
  useEffect(() => {
    if (pending.current > 0) return;
    shown.current = filesOf(value);
    setDraft((d) => ({ ...d, files: shown.current }));
  }, [value]);
  const change = (d: FilesDraft): void => {
    setDraft(d);
    if (d.files === shown.current) return;
    shown.current = d.files;
    pending.current += 1;
    saves.current = saves.current.then(async () => {
      setError(await onSave(f.key, d.files.length > 0 ? d.files.map((x) => ({ id: x.id })) : null));
      pending.current -= 1;
    });
  };
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="flex flex-col gap-1.5 px-2.5 py-1.5">
      <span id={`${id}-label`} className="text-ink-muted">
        {f.label}
      </span>
      {editable && !filledByPlatform(f) ? (
        <FileInput field={field} record={record} value={draft} onChange={change} control={{ id, 'aria-label': f.label }} />
      ) : filesOf(value).length > 0 ? (
        <FilesShown object={f.object} record={record} value={value} />
      ) : (
        <span className="text-ink-faint">Empty</span>
      )}
      {error !== undefined ? (
        <p role="alert" className="text-sm text-refused">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function InlineValue({ field, value, editable, calculated, onSave, compact }: InlineFieldProps): ReactElement {
  const f = field.props;
  const { meta, settings } = useWorkspace();
  const asking = useRecordRights().asking === true;
  const titles = useRelationTitles(f.type === 'relation' || f.type === 'person' ? [field] : [], [{ [f.key]: value }]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => toDraft(f, value));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const id = useId();
  const text = displayValue(f, value, { timeZone: settings.timeZone, relationTitle: titles });
  const canEdit = editable && calculated !== true && !filledByPlatform(f);

  const box = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  // The button that opened it is gone; the control takes its place, ready to be typed over.
  useEffect(() => {
    if (!editing) return;
    const control = box.current?.querySelector<HTMLElement>('input, textarea, button');
    control?.focus();
    if (control instanceof HTMLInputElement) control.select();
  }, [editing]);

  const open = (): void => {
    if (!canEdit) return;
    setDraft(toDraft(f, value));
    setError(undefined);
    setEditing(true);
  };
  const cancel = (): void => {
    pressing.current = false;
    setEditing(false);
    setError(undefined);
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
      cancel();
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
    if (f.type === 'person') return <LinkChip picture="person">{text}</LinkChip>;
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
      <label htmlFor={id} className="pr-2 leading-snug text-ink-muted [overflow-wrap:anywhere]">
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
        <div
          ref={box}
          className="flex min-w-0 flex-col gap-1.5"
          onKeyDown={keys}
          onPointerDown={() => {
            // Pressing Save or Cancel takes the focus from the box in some browsers, without leaving it.
            pressing.current = true;
          }}
          onPointerUp={() => {
            pressing.current = false;
          }}
          onBlur={(e) => {
            const stays = pressing.current || busy || e.currentTarget.contains(e.relatedTarget) || !document.hasFocus();
            if (!stays && !SAVES_ON_CHOICE.has(f.type)) void commit();
          }}
        >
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
            <SaveHint keys={f.type === 'longText' ? 'Ctrl Enter' : 'Enter'} busy={busy} onSave={() => void commit()} onCancel={cancel} />
          ) : null}
        </div>
      ) : canEdit ? (
        <button
          id={id}
          type="button"
          onClick={open}
          aria-label={`${f.label}: ${text || 'empty'}. Change it`}
          className="group/field touch flex min-w-0 cursor-text pointer-fine:min-h-[22px] items-center justify-between gap-2 text-left text-ink"
        >
          <span className="min-w-0 truncate">{shown}</span>
          <Pencil
            aria-hidden
            className="size-3.5 shrink-0 text-ink-faint opacity-0 group-hover/field:opacity-100 group-focus-visible/field:opacity-100"
          />
        </button>
      ) : (
        <div
          id={id}
          className={cn(
            '-mx-1.5 flex min-w-0 items-center justify-between gap-2 px-1.5 text-ink',
            // Until it is known whether you may change it, it is as high as it would then be.
            asking && calculated !== true && !filledByPlatform(f) ? 'touch pointer-fine:min-h-[22px]' : 'min-h-7',
          )}
        >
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
