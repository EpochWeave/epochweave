import { Input, OptionSelect, Switch, useToast } from '@ew/ui/components';
import type { SettingElement } from '@ew/shared/contracts';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { SettingRow, SettingsGroup, SettingsPage } from '../../shared/ui/settings-rows';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import type { RecordJson } from '../../shared/format/values';

export interface ModuleSettings {
  readonly module: string;
  readonly label: string;
  readonly description?: string;
  readonly settings: readonly (SettingElement & { readonly name: string; readonly effective: string | boolean | null })[];
}

/**
 * Each module's settings (ADR 0025): numbering patterns, defaults and so on. A change is a checked
 * metadata change (it can be rolled back from the history) and stays yours across upgrades.
 */
export function useModuleSettings(): { modules: ModuleSettings[]; loading: boolean; error: unknown } {
  const list = useRead<{ version: number; modules: ModuleSettings[] }>('settings.list');
  return { modules: list.data?.modules ?? [], loading: list.isLoading, error: list.error };
}

/** Settings > <module>: one module's settings, by group. */
export function ModuleSettingsPage({ module }: { module: string }): ReactElement | null {
  const { modules, error } = useModuleSettings();
  const m = modules.find((x) => x.module === module);
  if (error) return <ErrorNote error={error} />;
  if (!m) return null;
  return <ModuleSettingsBody m={m} />;
}

/** A module's settings by group, saved as you change them. */
export function ModuleSettingsBody({ m }: { m: ModuleSettings }): ReactElement {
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
    <SettingsPage>
      {groups.map((g) => (
        <SettingsGroup key={g} title={g === '' ? 'Settings' : g}>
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
        </SettingsGroup>
      ))}
      {set.error ? <ErrorNote error={set.error} /> : null}
    </SettingsPage>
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
      <SettingRow label={s.label} description={s.description}>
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
      </SettingRow>
    );
  if (s.type === 'select')
    return (
      <SettingRow label={s.label} description={hint}>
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
      </SettingRow>
    );
  if (s.type === 'record' && s.target !== undefined) return <RecordSetting s={s} disabled={disabled} onSave={onSave} />;
  return (
    <SettingRow label={s.label} description={hint}>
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
    </SettingRow>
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
    <SettingRow label={s.label} description={s.description}>
      {(p) => (
        <OptionSelect
          {...p}
          disabled={disabled}
          loading={records.isLoading}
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
    </SettingRow>
  );
}
