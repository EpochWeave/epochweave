import { type Component, type FieldInfo, layerName } from '../../shared/metadata/metadata';
import { ActionGroup, Button, DropdownMenuItem, FormField, Input, LedgerTable, OptionSelect, StatusBadge } from '@ew/ui/components';
import { type ChangeOp, changeProps, removeComponent, restoreProps } from '../../shared/metadata/changes';
import { Stages } from './stages';
import { NotFound } from '../../shared/workspace/not-found';
import { Documents } from './documents';
import { Plus } from 'lucide-react';
import { CapacitySection } from './capacity';
import type { FieldType } from '@ew/shared/contracts';
import { ErrorNote, PageHeader, Section } from '../../shared/ui/page';
import { type ReactElement, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { calculationOf } from './domain/calculations';
import { ObjectChecks } from './checks';
import { useWorkspace } from '../../shared/workspace/workspace';
import { useApply } from '../../shared/metadata/apply';
import { CalculationEditor, RecalculationNote } from './calculation';
import { FieldEditor } from './field-editor';
import { IconByName } from '../../shared/ui/icons';
import { IconDialog } from '../../shared/ui/icon-dialog';
import { objectIcon } from '../../shared/ui/own-icon';

export const TYPE_LABEL: Record<FieldType, string> = {
  text: 'Text',
  longText: 'Long text',
  integer: 'Whole number',
  decimal: 'Number',
  money: 'Money',
  boolean: 'Yes or no',
  date: 'Date',
  datetime: 'Date and time',
  person: 'Person of the workspace',
  select: 'One choice',
  multiSelect: 'Several choices',
  email: 'Email',
  phone: 'Phone',
  url: 'Link',
  relation: 'Link to a record',
  status: 'Status',
  json: 'Structured data',
  file: 'Files',
  image: 'Photos',
};

/** Where a property's value comes from, when it is not this component's own layer. */
export function Source({ c, prop }: { c: Component; prop: string }): ReactElement | null {
  const from = c.propSources[prop];
  if (from === undefined || from === c.definedBy) return null;
  return <StatusBadge tone="thread">Changed in {layerName(from).toLowerCase()}</StatusBadge>;
}

/** The object at this address. One that was just made is known a moment after its page opens: the form starts again with its names. */
export function ObjectPage(): ReactElement {
  const { meta } = useWorkspace();
  const { object = '' } = useParams();
  return <ObjectBuilder key={meta.object(object)?.id ?? `${object}?`} objectKey={object} />;
}

function ObjectBuilder({ objectKey }: { objectKey: string }): ReactElement {
  const { id, meta } = useWorkspace();
  const navigate = useNavigate();
  const o = meta.object(objectKey);
  const { run, error, busy, confirm } = useApply();
  const [editing, setEditing] = useState<FieldInfo | 'new'>();
  const [picking, setPicking] = useState(false);
  const [calculating, setCalculating] = useState<FieldInfo | 'new'>();
  const calculated = meta.calculatedFields(objectKey);
  const [singular, setSingular] = useState(o?.props.labelSingular ?? '');
  const [plural, setPlural] = useState(o?.props.labelPlural ?? '');
  if (!o) return <NotFound />;
  const fields = meta.allFields(objectKey);
  const icon = objectIcon(o.props, () => fields.map((f) => f.props.type));
  const textFields = fields.filter((f) => f.props.type === 'text');
  const labelsChanged = singular !== o.props.labelSingular || plural !== o.props.labelPlural;
  const removeObject = (): void => {
    const ops: ChangeOp[] =
      o.definedBy === 'tenant'
        ? [
            ...fields.filter((f) => f.definedBy === 'tenant').map((f) => ({ op: 'removeEntry' as const, id: f.id })),
            { op: 'removeEntry', id: o.id },
          ]
        : [removeComponent(meta, o)];
    run(`Remove ${o.props.labelPlural}`, ops, () => void navigate(`/w/${id}/settings/objects`));
  };
  return (
    <>
      <PageHeader
        context={
          <Link to={`/w/${id}/settings/objects`} className="hover:text-ink hover:underline">
            Settings / Objects
          </Link>
        }
        title={o.props.labelPlural}
        description={
          <>
            {o.props.key} · from {layerName(o.definedBy).toLowerCase()}
          </>
        }
        actions={
          <ActionGroup
            label="Actions"
            main={{ label: 'Open records', link: <NavLink to={`/w/${id}/o/${objectKey}`} /> }}
            menu={
              <DropdownMenuItem variant="destructive" disabled={busy} onSelect={removeObject}>
                {o.definedBy === 'tenant' ? 'Delete object' : 'Hide object'}
              </DropdownMenuItem>
            }
          />
        }
      />
      <div className="flex max-w-4xl flex-col gap-8 px-6 py-6">
        {error ? <ErrorNote error={error} /> : null}
        <Section title="Name and icon">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name of one" hint={<Source c={o} prop="labelSingular" />}>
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
            <FormField label="Name of many" hint={<Source c={o} prop="labelPlural" />}>
              {(p) => (
                <Input
                  {...p}
                  value={plural}
                  onChange={(e) => {
                    setPlural(e.target.value);
                  }}
                />
              )}
            </FormField>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-fit">
              <FormField label="Icon">
                {(p) => (
                  <Button
                    {...p}
                    variant="outline"
                    size="icon"
                    aria-label="Change the icon"
                    disabled={busy}
                    onClick={() => {
                      setPicking(true);
                    }}
                  >
                    <IconByName name={icon} strokeWidth={1.8} />
                  </Button>
                )}
              </FormField>
            </div>
            <div className="w-64">
              <FormField label="Records are named by">
                {(p) => (
                  <OptionSelect
                    {...p}
                    value={o.props.titleField}
                    placeholder="First text field"
                    options={textFields.map((f) => ({ value: f.props.key, label: f.props.label }))}
                    onValueChange={(v) => {
                      run('Change the naming field', [changeProps(meta, o, { titleField: v })]);
                    }}
                  />
                )}
              </FormField>
            </div>
            <Button
              disabled={!labelsChanged || busy}
              onClick={() => {
                run(`Rename ${o.props.labelPlural}`, [changeProps(meta, o, { labelSingular: singular, labelPlural: plural })]);
              }}
            >
              Save names
            </Button>
            {o.definedBy !== 'tenant' && (o.propSources['labelSingular'] === 'tenant' || o.propSources['labelPlural'] === 'tenant') ? (
              <Button
                variant="ghost"
                onClick={() => {
                  const op = restoreProps(meta, o, ['labelSingular', 'labelPlural']);
                  if (op) run('Restore the module’s names', [op]);
                }}
              >
                Use the module’s names
              </Button>
            ) : null}
          </div>
        </Section>
        <Section
          title="Fields"
          actions={
            <ActionGroup
              label="Field actions"
              menuLabel="More ways to add a field"
              size="default"
              main={{
                label: 'New field',
                icon: <Plus aria-hidden />,
                onSelect: () => {
                  setEditing('new');
                },
              }}
              menu={
                <DropdownMenuItem
                  onSelect={() => {
                    setCalculating('new');
                  }}
                >
                  New calculated field
                </DropdownMenuItem>
              }
            />
          }
        >
          <RecalculationNote object={objectKey} />
          <LedgerTable
            caption="Fields"
            rows={fields}
            rowKey={(f) => f.id}
            onOpen={(f) => {
              if (calculationOf(meta, f)) setCalculating(f);
              else setEditing(f);
            }}
            empty="No fields yet."
            columns={[
              { key: 'label', label: 'Label', render: (f) => f.props.label },
              { key: 'type', label: 'Type', render: (f) => TYPE_LABEL[f.props.type] },
              { key: 'key', label: 'Key', render: (f) => <span className="text-ink-muted">{f.props.key}</span> },
              {
                key: 'from',
                label: 'From',
                render: (f) => (
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {layerName(f.definedBy)}
                    {Object.entries(f.propSources).some(([, s]) => s !== f.definedBy) ? (
                      <StatusBadge tone="thread">Changed here</StatusBadge>
                    ) : null}
                  </span>
                ),
              },
              {
                key: 'flags',
                label: '',
                render: (f) => (
                  <span className="inline-flex gap-1">
                    {calculated.has(f.props.key) ? <StatusBadge>Calculated</StatusBadge> : null}
                    {f.props.required === true ? <StatusBadge>Required</StatusBadge> : null}
                    {f.props.hidden === true ? <StatusBadge>Hidden</StatusBadge> : null}
                  </span>
                ),
              },
            ]}
          />
        </Section>
        <Stages object={objectKey} />
        <ObjectChecks object={objectKey} />
        <CapacitySection object={objectKey} />
        <Documents object={objectKey} />
      </div>
      {calculating !== undefined ? (
        <CalculationEditor
          object={objectKey}
          field={calculating === 'new' ? undefined : calculating}
          onClose={() => {
            setCalculating(undefined);
          }}
          onSettings={(f) => {
            setCalculating(undefined);
            setEditing(f);
          }}
        />
      ) : null}
      {picking ? (
        <IconDialog
          label={o.props.labelPlural}
          value={icon}
          onChoose={(name) => {
            run(`Change the icon of ${o.props.labelPlural}`, [changeProps(meta, o, { icon: name })]);
          }}
          onClose={() => {
            setPicking(false);
          }}
        />
      ) : null}
      {editing !== undefined ? (
        <FieldEditor
          objectKey={objectKey}
          field={editing === 'new' ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
      {confirm}
    </>
  );
}
