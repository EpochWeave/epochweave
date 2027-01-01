import { Button, FormField, Input, LedgerTable, SimpleDialog, StatusBadge, Textarea } from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { defineField, defineObject, keyFromLabel } from '../../shared/metadata/changes';
import { layerName } from '../../shared/metadata/metadata';
import { ErrorNote, Section } from '../../shared/ui/page';
import { type ReactElement, useState } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { useWorkspace } from '../../shared/workspace/workspace';
import { useApply } from '../../shared/metadata/apply';
import { IconByName } from '../../shared/ui/icons';
import { objectIcon } from '../../shared/ui/own-icon';

export function Objects(): ReactElement {
  const { id, meta } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const all = meta.allObjects();
  return (
    <Section
      title="What this workspace keeps"
      actions={
        <Button
          size="sm"

          onClick={() => {
            setAdding(true);
          }}
        >
          <Plus aria-hidden />
          New object
        </Button>
      }
    >
      <p className="-mt-1 max-w-[70ch] text-sm text-ink-muted">
        Each kind of record, with its fields and stages. A change is checked first and becomes a version you can go back to.
      </p>
      <LedgerTable
        caption="Objects"
        rows={all}
        rowKey={(o) => o.id}
        empty="No objects yet. Add one, or install a module."
        columns={[
          {
            key: 'name',
            label: 'Name',
            render: (o) => (
              <NavLink className="inline-flex items-center gap-2.5 font-medium hover:underline" to={`/w/${id}/builder/${o.props.key}`}>
                <IconByName
                  name={objectIcon(o.props, () => meta.fields(o.props.key).map((f) => f.props.type))}
                  className="size-4 shrink-0 text-ink-muted"
                  strokeWidth={1.8}
                />
                {o.props.labelPlural}
              </NavLink>
            ),
          },
          { key: 'key', label: 'Key', render: (o) => <span className="text-ink-muted">{o.props.key}</span> },
          { key: 'fields', label: 'Fields', align: 'end', render: (o) => meta.allFields(o.props.key).length },
          { key: 'from', label: 'From', render: (o) => layerName(o.definedBy) },
          { key: 'hidden', label: '', render: (o) => (o.props.hidden === true ? <StatusBadge>Hidden</StatusBadge> : null) },
        ]}
      />
      {adding ? (
        <NewObject
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function NewObject({ onClose }: { onClose: () => void }): ReactElement {
  const { id, meta } = useWorkspace();
  const navigate = useNavigate();
  const { run, error, busy, confirm } = useApply();
  const [singular, setSingular] = useState('');
  const [plural, setPlural] = useState('');
  const [description, setDescription] = useState('');
  const key = `custom.${keyFromLabel(singular)}`;
  const taken = meta.object(key) !== undefined;
  const create = (): void => {
    const name = keyFromLabel(singular);
    run(
      `Add ${plural || singular}`,
      [
        defineObject({ key, labelSingular: singular, labelPlural: plural || `${singular}s`, description, titleField: 'name' }),
        // Every object starts with a name, so its records can be told apart.
        defineField(key, { key: 'name', type: 'text', label: 'Name', required: true }),
      ],
      () => {
        onClose();
        void navigate(`/w/${id}/builder/custom.${name}`);
      },
    );
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="New object"
      description="An object is a kind of thing you keep records of."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || keyFromLabel(singular) === '' || taken} onClick={create}>
            Create object
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Name of one"
            hint={keyFromLabel(singular) ? `Key: ${key}` : 'Such as Property'}
            error={taken ? 'An object with this key exists' : undefined}
          >
            {(p) => (
              <Input
                {...p}
                value={singular}
                onChange={(e) => {
                  setSingular(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Name of many" hint="Such as Properties">
            {(p) => (
              <Input
                {...p}
                value={plural}
                placeholder={singular ? `${singular}s` : ''}
                onChange={(e) => {
                  setPlural(e.target.value);
                }}
              />
            )}
          </FormField>
        </div>
        <FormField label="Description">
          {(p) => (
            <Textarea
              {...p}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
              }}
            />
          )}
        </FormField>
        {error ? <ErrorNote error={error} /> : null}
      </div>
      {confirm}
    </SimpleDialog>
  );
}
