import { FormField, Input, OptionSelect, Switch, useToast } from '@ew/ui/components';
import type { SettingElement } from '@ew/shared/contracts';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import type { RecordJson } from '../../domain/values';

interface ModuleSettings {
  readonly module: string;
  readonly label: string;
  readonly description?: string;
  readonly settings: readonly (SettingElement & { readonly name: string; readonly effective: string | boolean | null })[];
}

/**
 * Each module's settings (ADR 0025): numbering patterns, defaults and so on. A change is a checked
 * metadata change (it can be rolled back from the history) and stays yours across upgrades.
 */
export function ModuleSettingsList(): ReactElement | null {
  const list = useRead<{ version: number; modules: ModuleSettings[] }>('settings.list');
  if (!list.data || list.data.modules.length === 0) return list.error ? <ErrorNote error={list.error} /> : null;
  return (
    <div className="flex flex-col gap-10">
      {list.data.modules.map((m) => (
        <OneModule key={m.module} m={m} />
      ))}
    </div>
  );
}

function OneModule({ m }: { m: ModuleSettings }): ReactElement {
  const { can } = useWorkspace();
  const set = useWrite<{ module: string; setting: string; value: string | number | boolean | null }>('settings.set');
  const toast = useToast();
  const off = !can('manageMetadata');
  const save = (setting: string, value: string | boolean | null): void => {
    set.mutate(
      { module: m.module, setting, value },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: 'Saved' });
        },
      },
    );
  };
  const groups = [...new Set(m.settings.map((s) => s.group ?? ''))];
  return (
    <Section title={`${m.label} settings`}>
      {m.description !== undefined ? <p className="max-w-prose text-ink-muted">{m.description}</p> : null}
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-3">
          {g !== '' ? <h3 className="font-medium">{g}</h3> : null}
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            {m.settings
              .filter((s) => (s.group ?? '') === g)
              .map((s) => (
                <SettingControl
                  key={`${s.id}:${String(s.effective)}`}
                  s={s}
                  disabled={off}
                  onSave={(v) => {
                    save(s.id, v);
                  }}
                />
              ))}
          </div>
        </div>
      ))}
      {set.error ? <ErrorNote error={set.error} /> : null}
    </Section>
  );
}

/** A preview of a numbering pattern for today: INV-{YYYY}-{####} → INV-2026-0001. */
function patternExample(p: string): string {
  const now = new Date();
  return p
    .replace('{YYYY}', String(now.getFullYear()))
    .replace('{YY}', String(now.getFullYear()).slice(2))
    .replace('{MM}', String(now.getMonth() + 1).padStart(2, '0'))
    .replace(/\{(#+)\}/, (_, h: string) => '1'.padStart(h.length, '0'))
    .replace(/\{([a-zA-Z]+)\}/g, (_, k: string) => (k === 'journalCode' ? 'GJ' : k));
}

function SettingControl({
  s,
  disabled,
  onSave,
}: {
  s: ModuleSettings['settings'][number];
  disabled: boolean;
  onSave: (v: string | boolean | null) => void;
}): ReactElement {
  const current = s.effective === null ? '' : String(s.effective);
  const [draft, setDraft] = useState(current);
  const fallback = typeof s.default === 'string' || typeof s.default === 'number' ? String(s.default) : undefined;
  const hint =
    s.type === 'pattern' && draft !== ''
      ? `Next looks like ${patternExample(draft)}`
      : (s.description ?? (fallback !== undefined && current !== fallback ? `Default: ${fallback}` : undefined));
  if (s.type === 'boolean')
    return (
      <FormField label={s.label} {...(s.description !== undefined ? { hint: s.description } : {})} layout="inline">
        {(p) => (
          <Switch
            {...p}
            disabled={disabled}
            checked={s.effective === true}
            onCheckedChange={(v) => {
              onSave(v);
            }}
          />
        )}
      </FormField>
    );
  if (s.type === 'select')
    return (
      <FormField label={s.label} {...(hint !== undefined ? { hint } : {})}>
        {(p) => (
          <OptionSelect
            {...p}
            disabled={disabled}
            value={current}
            onValueChange={(v) => {
              onSave(v);
            }}
            options={(s.options ?? []).map((o) => ({ value: o.id, label: o.label }))}
          />
        )}
      </FormField>
    );
  if (s.type === 'record' && s.target !== undefined) return <RecordSetting s={s} disabled={disabled} onSave={onSave} />;
  return (
    <FormField label={s.label} {...(hint !== undefined ? { hint } : {})}>
      {(p) => (
        <Input
          {...p}
          disabled={disabled}
          value={draft}
          type={s.type === 'date' ? 'date' : 'text'}
          inputMode={s.type === 'number' ? 'decimal' : undefined}
          {...(fallback !== undefined ? { placeholder: fallback } : {})}
          className={s.type === 'pattern' || s.type === 'currency' ? 'font-mono' : undefined}
          onChange={(e) => {
            setDraft(s.type === 'currency' ? e.target.value.toUpperCase() : e.target.value);
          }}
          onBlur={() => {
            if (draft === current) return;
            onSave(draft.trim() === '' ? null : draft.trim());
          }}
        />
      )}
    </FormField>
  );
}

function RecordSetting({
  s,
  disabled,
  onSave,
}: {
  s: ModuleSettings['settings'][number];
  disabled: boolean;
  onSave: (v: string | null) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const target = s.target ?? '';
  const records = useRead<{ records: RecordJson[] }>('records.list', { object: target, limit: 200 });
  const titleField = meta.object(target)?.props.titleField;
  return (
    <FormField label={s.label} {...(s.description !== undefined ? { hint: s.description } : {})}>
      {(p) => (
        <OptionSelect
          {...p}
          disabled={disabled}
          value={s.effective === null ? '' : String(s.effective)}
          onValueChange={(v) => {
            onSave(v);
          }}
          options={(records.data?.records ?? []).map((r) => ({
            value: r.id,
            label: titleField !== undefined && typeof r.values[titleField] === 'string' ? r.values[titleField] : r.id,
          }))}
        />
      )}
    </FormField>
  );
}
