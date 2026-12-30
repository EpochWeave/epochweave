import type { WorkflowTrigger } from '@ew/shared/contracts';
import { Button, FormField, SimpleDialog } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { FieldInput } from '../records';

/** The object a workflow starts with a record of, if it does. */
export const startsWith = (t: WorkflowTrigger): string | undefined =>
  t.type === 'recordEvent' || t.type === 'manual' ? t.object : undefined;

/** Which record to try a workflow on. */
export function TryDialog({
  object,
  busy,
  error,
  onTry,
  onClose,
}: {
  object: string;
  busy: boolean;
  error?: ReactElement;
  onTry: (record: string | undefined) => void;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const [record, setRecord] = useState('');
  const one = (meta.object(object)?.props.labelSingular ?? 'record').toLowerCase();
  const props = { object: 'custom.value', key: 'tryOn', type: 'relation' as const, label: `Which ${one}`, target: object };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Try this workflow"
      description={`See what each step would do with a real ${one}. Nothing is saved and nothing is sent.`}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              onTry(record === '' ? undefined : record);
            }}
          >
            {busy ? 'Trying' : 'Try it'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FormField label={`Which ${one}`} hint={`Leave it empty to use the latest ${one}`}>
          {(p) => (
            <FieldInput
              field={{ id: 'field:custom.value.tryOn', type: 'field', props, ownership: {}, definedBy: 'tenant', propSources: {} }}
              value={record}
              control={p}
              onChange={(v) => {
                setRecord(typeof v === 'string' ? v : '');
              }}
            />
          )}
        </FormField>
        {error}
      </div>
    </SimpleDialog>
  );
}
