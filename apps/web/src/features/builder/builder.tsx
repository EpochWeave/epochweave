import {
  ActionGroup,
  Button,
  Checkbox,
  DropdownMenuItem,
  FormField,
  Input,
  LedgerTable,
  OptionSelect,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useToast,
} from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { FIELD_TYPES, type FieldType } from '@ew/shared/contracts';
import { useState, type ReactElement } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { CapacitySection } from './capacity';
import { ObjectChecks } from './checks';
import { FieldMore, moreProps, numberProblem, readMore } from './field-more';
import { Stages } from './stages';
import { InterfaceGallery } from '../interfaces';
import { ApiError } from '../../shared/api/client';
import { DataLossDialog, lossOf, useApply } from '../../shared/metadata/apply';
import { usePeople } from '../../shared/workspace/people';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { CalculationEditor, RecalculationNote } from './calculation';
import { Documents } from './documents';
import { NotFound } from '../../shared/workspace/not-found';
import { ErrorNote, PageHeader, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import {
  changeProps,
  defineField,
  defineObject,
  keyFromLabel,
  removeComponent,
  restoreProps,
  type ChangeOp,
} from '../../shared/metadata/changes';
import { calculationOf } from './domain/calculations';
import { isFileField } from '../../shared/format/files';
import { layerName, type Component, type FieldInfo } from '../../shared/metadata/metadata';
import { formatMoment } from '../../shared/format/dates';

const TYPE_LABEL: Record<FieldType, string> = {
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
function Source({ c, prop }: { c: Component; prop: string }): ReactElement | null {
  const from = c.propSources[prop];
  if (from === undefined || from === c.definedBy) return null;
  return <StatusBadge tone="thread">Changed in {layerName(from).toLowerCase()}</StatusBadge>;
}

export function Builder(): ReactElement {
  const { id, meta } = useWorkspace();
  const { object, tab = 'objects' } = useParams();
  const navigate = useNavigate();
  // An object that was just made is known a moment after its page opens: the form starts again with its names.
  if (object !== undefined) return <ObjectBuilder key={meta.object(object)?.id ?? `${object}?`} objectKey={object} />;
  return (
    <>
      <PageHeader
        title="Builder"
        description="The objects, fields and status flows of this workspace. Each change is checked first and becomes a version you can roll back."
        actions={<ActionGroup label="Actions" main={{ label: 'Build with AI', link: <NavLink to={`/w/${id}/compose`} /> }} />}
      />
      <Tabs value={tab} onValueChange={(t) => void navigate(`/w/${id}/builder${t === 'objects' ? '' : `/~/${t}`}`)} className="px-6">
        <TabsList variant="line" aria-label="Builder">
          <TabsTrigger value="objects">Objects</TabsTrigger>
          <TabsTrigger value="interfaces">Interfaces</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="objects" className="py-6">
          <Objects />
        </TabsContent>
        <TabsContent value="interfaces" className="py-6">
          <InterfaceGallery />
        </TabsContent>
        <TabsContent value="history" className="py-6">
          <MetadataHistory />
        </TabsContent>
      </Tabs>
      <p className="px-6 pb-6 text-sm text-ink-muted">
        Version {meta.version}
        {meta.resolved.modules.length > 0 ? ` · Modules: ${meta.resolved.modules.map((m) => `${m.key} ${m.version}`).join(', ')}` : ''}
      </p>
    </>
  );
}

function Objects(): ReactElement {
  const { id, meta } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const all = meta.allObjects();
  return (
    <Section
      title="Objects"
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
              <NavLink className="font-medium hover:underline" to={`/w/${id}/builder/${o.props.key}`}>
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

function ObjectBuilder({ objectKey }: { objectKey: string }): ReactElement {
  const { id, meta } = useWorkspace();
  const navigate = useNavigate();
  const o = meta.object(objectKey);
  const { run, error, busy, confirm } = useApply();
  const [editing, setEditing] = useState<FieldInfo | 'new'>();
  const [calculating, setCalculating] = useState<FieldInfo | 'new'>();
  const calculated = meta.calculatedFields(objectKey);
  const [singular, setSingular] = useState(o?.props.labelSingular ?? '');
  const [plural, setPlural] = useState(o?.props.labelPlural ?? '');
  if (!o) return <NotFound />;
  const fields = meta.allFields(objectKey);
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
    run(`Remove ${o.props.labelPlural}`, ops, () => void navigate(`/w/${id}/builder`));
  };
  return (
    <>
      <PageHeader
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
        <Section title="Names">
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

function FieldEditor({
  objectKey,
  field,
  onClose,
}: {
  objectKey: string;
  field: FieldInfo | undefined;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const p0 = field?.props;
  const [label, setLabel] = useState(p0?.label ?? '');
  const [type, setType] = useState<FieldType>(p0?.type ?? 'text');
  const [description, setDescription] = useState(p0?.description ?? '');
  const [required, setRequired] = useState(p0?.required === true);
  const [hidden, setHidden] = useState(p0?.hidden === true);
  const [more, setMore] = useState(() => readMore(p0));
  const [remind, setRemind] = useState(p0?.remind === undefined ? '' : String(p0.remind));
  const [options, setOptions] = useState((p0?.options ?? []).map((o) => o.label).join('\n'));
  const [target, setTarget] = useState(p0?.target);
  const [currency, setCurrency] = useState(p0?.currency ?? '');
  const [most, setMost] = useState(p0?.maxFiles === undefined ? '' : String(p0.maxFiles));
  const key = p0?.key ?? keyFromLabel(label);
  const isNew = field === undefined;
  const locked = (prop: string): boolean => field !== undefined && field.definedBy !== 'tenant' && field.ownership[prop] === 'locked';
  const withOptions = type === 'select' || type === 'multiSelect' || type === 'status';
  const optionList = options
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ id: p0?.options?.find((o) => o.label === l)?.id ?? (keyFromLabel(l) || l.toLowerCase()), label: l }));
  const props: Record<string, unknown> = {
    label,
    ...(description !== '' ? { description } : {}),
    required,
    hidden,
    ...(withOptions ? { options: optionList } : {}),
    ...(type === 'relation' && target !== undefined ? { target } : {}),
    // Undefined takes an earlier reminder off again.
    ...(type === 'date' || type === 'datetime' ? { remind: remind === '' ? undefined : Number(remind) } : {}),
    ...moreProps(more, p0),
    ...(type === 'money' && currency !== '' ? { currency: currency.toUpperCase() } : {}),
    ...(isFileField({ type }) && most !== '' ? { maxFiles: Number(most) } : {}),
  };
  const save = (): void => {
    if (isNew) run(`Add field ${label}`, [defineField(objectKey, { key, type, ...props })], onClose);
    else {
      const changed = Object.fromEntries(
        Object.entries(props).filter(
          ([k, v]) =>
            JSON.stringify(v) !==
            JSON.stringify((field.props as Record<string, unknown>)[k] ?? (k === 'required' || k === 'hidden' ? false : undefined)),
        ),
      );
      if (Object.keys(changed).length === 0) onClose();
      else run(`Change field ${field.props.label}`, [changeProps(meta, field, changed)], onClose);
    }
  };
  const ownChanges =
    field !== undefined && field.definedBy !== 'tenant'
      ? Object.entries(field.propSources)
          .filter(([, s]) => s === 'tenant')
          .map(([k]) => k)
      : [];
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={isNew ? 'New field' : `Field: ${field.props.label}`}
      description={
        field && field.definedBy !== 'tenant'
          ? `From ${layerName(field.definedBy).toLowerCase()}. Your changes are kept on top of it and survive module upgrades.`
          : undefined
      }
      actions={
        <>
          {field?.definedBy === 'tenant' && !calculationOf(meta, field) ? (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                run(`Delete field ${field.props.label}`, [removeComponent(meta, field)], onClose);
              }}
            >
              Delete field
            </Button>
          ) : null}
          {ownChanges.length > 0 && field ? (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                const op = restoreProps(meta, field, ownChanges);
                if (op) run(`Restore field ${field.props.label}`, [op], onClose);
              }}
            >
              Undo my changes
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy || label === '' || key === '' || (more.sequence !== undefined && numberProblem(more.sequence.pattern) !== undefined)
            }
            onClick={save}
          >
            {isNew ? 'Add field' : 'Save field'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Label" hint={field ? <Source c={field} prop="label" /> : key ? `Key: ${key}` : undefined}>
            {(p) => (
              <Input
                {...p}
                disabled={locked('label')}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Type" hint={isNew ? undefined : 'The type cannot change once records may hold values.'}>
            {(p) => (
              <OptionSelect
                {...p}
                disabled={!isNew}
                value={type}
                onValueChange={(v) => {
                  setType(v as FieldType);
                  setMore({});
                }}
                options={FIELD_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
              />
            )}
          </FormField>
        </div>
        <FormField label="Description" hint="Shown under the field on forms.">
          {(p) => (
            <Textarea
              {...p}
              disabled={locked('description')}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
              }}
            />
          )}
        </FormField>
        {withOptions ? (
          <FormField label="Choices" hint="One per line.">
            {(p) => (
              <Textarea
                {...p}
                disabled={locked('options')}
                value={options}
                onChange={(e) => {
                  setOptions(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        {type === 'relation' ? (
          <FormField label="Links to">
            {(p) => (
              <OptionSelect
                {...p}
                disabled={!isNew}
                value={target}
                placeholder="Choose an object"
                onValueChange={setTarget}
                options={meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }))}
              />
            )}
          </FormField>
        ) : null}
        {type === 'date' || type === 'datetime' ? (
          <FormField
            label="Remind, days before"
            hint="In the morning: the people named on the record, or its maker. 0 is on the day; leave empty for no reminder."
          >
            {(p) => (
              <Input
                {...p}
                className="w-24"
                inputMode="numeric"
                maxLength={3}
                disabled={locked('remind')}
                value={remind}
                onChange={(e) => {
                  setRemind(e.target.value.replace(/\D/g, ''));
                }}
              />
            )}
          </FormField>
        ) : null}
        {type === 'money' ? (
          <FormField label="Currency" hint="Leave empty to choose a currency on each record.">
            {(p) => (
              <Input
                {...p}
                className="w-24 uppercase"
                maxLength={3}
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        {isFileField({ type }) ? (
          <FormField label="Most files" hint="How many one record may hold: 1 to 20. Leave empty for 10.">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                max={20}
                className="w-24"
                disabled={locked('maxFiles')}
                value={most}
                onChange={(e) => {
                  setMost(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        <FieldMore
          object={objectKey}
          fieldKey={key}
          type={type}
          target={target}
          options={optionList}
          more={more}
          locked={locked}
          onChange={setMore}
        />
        <label className="inline-flex items-center gap-2">
          <Checkbox
            disabled={locked('required')}
            checked={required}
            onCheckedChange={(v) => {
              setRequired(v === true);
            }}
          />
          Required
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox
            disabled={locked('hidden')}
            checked={hidden}
            onCheckedChange={(v) => {
              setHidden(v === true);
            }}
          />
          Hidden from lists and forms
        </label>
        {error ? <ErrorNote error={error} /> : null}
      </div>
      {confirm}
    </SimpleDialog>
  );
}

interface Version {
  readonly version: number;
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly title: string;
  readonly source: string;
}

function MetadataHistory(): ReactElement {
  const { meta, settings } = useWorkspace();
  const history = useRead<Version[]>('metadata.history');
  const rollback = useWrite<{ toVersion: number; expectedVersion: number; approveDestructive?: boolean }>('metadata.rollback');
  const toast = useToast();
  const { names } = usePeople();
  const [losing, setLosing] = useState<{ version: number; message: string }>();
  const restore = (version: number, approveDestructive = false): void => {
    setLosing(undefined);
    rollback.mutate(
      { toVersion: version, expectedVersion: meta.version, ...(approveDestructive ? { approveDestructive } : {}) },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: `Restored version ${String(version)}` });
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL') setLosing({ version, message: lossOf(e) });
        },
      },
    );
  };
  const error = history.error ?? (losing === undefined ? rollback.error : null);
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <Section title="Versions">
      {error ? <ErrorNote error={error} /> : null}
      <LedgerTable
        caption="Metadata versions"
        rows={[...(history.data ?? [])].reverse()}
        rowKey={(v) => String(v.version)}
        loading={history.isLoading}
        empty="No changes yet."
        columns={[
          { key: 'version', label: 'Version', align: 'end', width: '6rem', render: (v) => v.version },
          { key: 'title', label: 'Change', render: (v) => v.title },
          {
            key: 'by',
            label: 'By',
            render: (v) =>
              v.source === 'ai' ? 'AI' : v.actor.type === 'module' ? `Module ${v.actor.id}` : (names.get(v.actor.id) ?? 'Someone who left'),
          },
          { key: 'at', label: 'When', render: (v) => when(v.at) },
          {
            key: 'restore',
            label: '',
            width: '8rem',
            render: (v) =>
              v.version === meta.version ? (
                <StatusBadge tone="settled">Current</StatusBadge>
              ) : (
                <ConfirmButton
                  label="Restore"
                  tone="plain"
                  title={`Go back to version ${String(v.version)}?`}
                  description={`Everything built since then goes, for everyone: objects, fields, screens, reports and workflows. You can come back to version ${String(meta.version)} from here.`}
                  disabled={rollback.isPending}
                  onConfirm={() => {
                    restore(v.version);
                  }}
                />
              ),
          },
        ]}
      />
      <DataLossDialog
        message={losing?.message}
        onKeep={() => {
          setLosing(undefined);
          rollback.reset();
        }}
        onRemove={() => {
          if (losing) restore(losing.version, true);
        }}
      />
    </Section>
  );
}
