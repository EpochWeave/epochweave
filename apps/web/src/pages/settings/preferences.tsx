import { FormField, OptionSelect, ToggleGroup, ToggleGroupItem, useToast } from '@ew/ui/components';
import type { UserPreferences } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { ErrorNote, Section } from '../../app/ui';
import { useWorkspace, useWrite } from '../../app/workspace';
import { dateOptions, numberOptions, timeOptions } from './general';

const WORKSPACE = 'workspace';

/** Your theme and how dates, times and numbers look to you; others are not affected. */
export function Preferences(): ReactElement {
  const { prefs, settings } = useWorkspace();
  const write = useWrite<Record<string, unknown>, UserPreferences>('me.setPreferences');
  const toast = useToast();
  const save = (change: Record<string, unknown>): void => {
    write.mutate(change, {
      onSuccess: () => {
        toast({ tone: 'settled', message: 'Saved' });
      },
    });
  };
  const l = settings.locale;
  const pick = (
    label: string,
    key: 'dateFormat' | 'timeFormat' | 'numberFormat',
    options: { value: string; label: string }[],
    ws: string,
  ) => (
    <FormField label={label}>
      {(p) => (
        <OptionSelect
          {...p}
          value={prefs[key] ?? WORKSPACE}
          onValueChange={(v) => {
            save({ [key]: v === WORKSPACE ? null : v });
          }}
          options={[{ value: WORKSPACE, label: `As the workspace (${options.find((o) => o.value === ws)?.label ?? ws})` }, ...options]}
        />
      )}
    </FormField>
  );
  return (
    <div className="flex flex-col gap-10">
      <Section title="Appearance">
        <p className="max-w-prose text-ink-muted">Applies to you in every workspace you belong to.</p>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label="Theme"
          value={prefs.theme}
          onValueChange={(v) => {
            if (v) save({ theme: v });
          }}
          className="w-fit"
        >
          <ToggleGroupItem value="system">Match my device</ToggleGroupItem>
          <ToggleGroupItem value="light">Light</ToggleGroupItem>
          <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
        </ToggleGroup>
      </Section>
      <Section title="Formats">
        <p className="max-w-prose text-ink-muted">
          How dates, times and numbers are shown to you. Reports you export and documents you send use the workspace’s formats.
        </p>
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          {pick('Dates', 'dateFormat', dateOptions, l.dateFormat)}
          {pick('Times', 'timeFormat', timeOptions, l.timeFormat)}
          {pick('Numbers', 'numberFormat', numberOptions, l.numberFormat)}
        </div>
      </Section>
      {write.error ? <ErrorNote error={write.error} /> : null}
    </div>
  );
}
