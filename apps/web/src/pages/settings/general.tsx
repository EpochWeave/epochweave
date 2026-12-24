import { Button, FormField, OptionSelect, useToast } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../app/ui';
import { useWorkspace, useWrite } from '../../app/workspace';

const zones = (): string[] => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
};

export function GeneralSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const [zone, setZone] = useState(settings.timeZone);
  const save = useWrite<{ timeZone: string }>('workspace.setTimeZone');
  const toast = useToast();
  const editable = can('manageMetadata');
  return (
    <Section title="Time zone">
      <p className="max-w-prose text-ink-muted">Dates and times show in this zone, and scheduled workflows run by its clock.</p>
      <div className="flex max-w-md items-end gap-2">
        <div className="flex-1">
          <FormField label="Workspace time zone">
            {(p) => (
              <OptionSelect
                {...p}
                disabled={!editable}
                value={zone}
                onValueChange={setZone}
                options={[...new Set([settings.timeZone, ...zones()])].map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))}
              />
            )}
          </FormField>
        </div>
        {editable ? (
          <Button
            disabled={zone === settings.timeZone || save.isPending}
            onClick={() => {
              save.mutate(
                { timeZone: zone },
                {
                  onSuccess: () => {
                    toast({ tone: 'settled', message: 'Time zone saved' });
                  },
                },
              );
            }}
          >
            Save time zone
          </Button>
        ) : null}
      </div>
      {save.error ? <ErrorNote error={save.error} /> : null}
    </Section>
  );
}
