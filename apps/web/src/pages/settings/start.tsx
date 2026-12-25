import { Button, OptionSelect, RadioGroup, RadioGroupItem, cn, useToast } from '@ew/ui/components';
import { Eye } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { IconByName } from '../../app/icons';
import { ErrorNote } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import { entryTarget, startPath } from '../../domain/start';
import type { DashboardSummary } from '../../reports/pin';
import { useNavEntries } from '../nav';

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly note: string;
  readonly icon: string;
}

/** The drop-down's value for the fallback, which is stored as "". */
const FALLBACK = '__fallback';

const KIND_NOTE: Record<string, string> = {
  object: 'List',
  view: 'Saved view',
  screen: 'Screen',
  report: 'Report',
  page: 'Page',
};

/** The places a start page can be: the sidebar's entries, in its order (and, for you, your dashboards). */
export function useStartChoices(personal: boolean): Choice[] {
  const { meta } = useWorkspace();
  const entries = useNavEntries();
  const mine = useRead<DashboardSummary[]>('dashboards.list', {}, { enabled: personal });
  const flat = entries.flatMap((e) => (e.kind === 'folder' ? e.children : [e])).filter((e) => !e.hidden);
  const fromNav = flat.flatMap((e): Choice[] => {
    const value = entryTarget(e, meta);
    if (value === undefined) return [];
    const dashboard = e.kind === 'report' && meta.report(value)?.props.kind === 'dashboard';
    const note = dashboard
      ? 'Dashboard shared with the workspace'
      : e.to === '/approvals'
        ? 'What is waiting on each person'
        : (KIND_NOTE[e.kind] ?? '');
    return [{ value, label: e.label, note, icon: e.icon }];
  });
  const own = (mine.data ?? [])
    .filter((d) => !d.shared)
    .map((d) => ({ value: d.id, label: d.name, note: 'Your dashboard', icon: 'dashboard' }));
  return [...fromNav, ...own];
}

/** One radio row with an icon, as in the start page design. */
function Option({ choice, chosen }: { choice: Choice; chosen: boolean }): ReactElement {
  return (
    <label
      className={cn(
        'grid cursor-pointer grid-cols-[18px_34px_1fr] items-center gap-3 rounded-[10px] border px-3.5 py-2.5',
        chosen ? 'border-ink bg-sunken/40' : 'border-rule hover:border-ink/40',
      )}
    >
      <RadioGroupItem value={choice.value} aria-label={choice.label} />
      <span aria-hidden className="grid size-[34px] place-items-center rounded-[9px] bg-sunken text-ink-muted">
        <IconByName name={choice.icon} className="size-[17px]" strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className={cn('block text-ink', chosen ? 'font-semibold' : 'font-medium')}>{choice.label}</span>
        <span className="block truncate text-[12.5px] text-ink-muted">{choice.note}</span>
      </span>
    </label>
  );
}

/** Choose a start page from a list, then save it. */
export function StartChooser({
  value,
  choices,
  fallback,
  onSave,
  saving,
  error,
  disabled,
  compact,
}: {
  value: string;
  choices: readonly Choice[];
  /** The first choice: "" (first in the sidebar, or the workspace's choice). */
  fallback: { label: string; note: string };
  onSave: (value: string) => void;
  saving: boolean;
  error: unknown;
  disabled?: boolean;
  /** One drop-down instead of the list (in the profile, where it is one setting of many). */
  compact?: boolean;
}): ReactElement {
  const { meta } = useWorkspace();
  const [draft, setDraft] = useState<string>();
  const current = draft ?? value;
  // A choice whose page is gone shows as the fallback.
  const shown = current === '' || choices.some((c) => c.value === current) ? current : '';
  const label = choices.find((c) => c.value === shown)?.label;
  return (
    <div className="flex flex-col gap-4">
      {compact === true ? (
        <OptionSelect
          aria-label="Open on"
          className="max-w-md"
          value={shown === '' ? FALLBACK : shown}
          onValueChange={(v) => {
            setDraft(v === FALLBACK ? '' : v);
          }}
          options={[
            { value: FALLBACK, label: `${fallback.label} (${fallback.note})` },
            ...choices.map((c) => ({ value: c.value, label: c.label })),
          ]}
        />
      ) : (
        <RadioGroup
          aria-label="Open on"
          value={shown}
          onValueChange={setDraft}
          disabled={disabled === true}
          className="flex flex-col gap-2"
        >
          <Option choice={{ value: '', label: fallback.label, note: fallback.note, icon: 'home' }} chosen={shown === ''} />
          {choices.map((c) => (
            <Option key={c.value} choice={c} chosen={shown === c.value} />
          ))}
        </RadioGroup>
      )}
      {shown !== '' && label !== undefined && startPath(shown, meta) !== undefined ? (
        <div
          role="note"
          className="grid grid-cols-[18px_1fr] gap-2.5 rounded-[10px] bg-sunken/60 px-3.5 py-3 text-[13px] leading-relaxed text-ink-muted"
        >
          <Eye aria-hidden className="size-[17px]" />
          <span>Someone who can’t open {label} starts at the next sidebar entry they can open.</span>
        </div>
      ) : null}
      {error ? <ErrorNote error={error} /> : null}
      {disabled === true ? null : (
        <div className="flex gap-2">
          <Button
            disabled={saving || draft === undefined || draft === value}
            onClick={() => {
              if (draft !== undefined) onSave(draft);
            }}
          >
            Save
          </Button>
          <Button
            variant="outline"
            disabled={draft === undefined}
            onClick={() => {
              setDraft(undefined);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

/** Settings > Start page: where the workspace opens for everyone who has not chosen their own. */
export function StartSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const choices = useStartChoices(false);
  const save = useWrite<{ start: { page: string } }>('workspace.update');
  const toast = useToast();
  return (
    <div className="flex max-w-[720px] flex-col gap-5">
      <p className="text-ink-muted">Where the workspace opens. People can choose their own in their profile; theirs wins.</p>
      <StartChooser
        value={settings.start.page ?? ''}
        choices={choices}
        fallback={{ label: 'First in the sidebar', note: 'Whatever is at the top of the sidebar for each person' }}
        saving={save.isPending}
        error={save.error}
        disabled={!can('manageMetadata')}
        onSave={(page) => {
          save.mutate(
            { start: { page } },
            {
              onSuccess: () => {
                toast({ tone: 'settled', message: 'Start page saved' });
              },
            },
          );
        }}
      />
    </div>
  );
}
