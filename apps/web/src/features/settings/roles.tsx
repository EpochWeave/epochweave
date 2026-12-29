import {
  Button,
  Checkbox,
  FormField,
  Input,
  OptionSelect,
  SimpleDialog,
  StatusBadge,
  Textarea,
  useToast,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { Fragment, useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';

type Scope = 'all' | 'own';
interface ObjectGrant {
  read?: Scope;
  create?: boolean;
  update?: Scope;
  delete?: Scope;
  hide?: string[];
}
interface Role {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly grants: { capabilities: string[]; objects: Record<string, ObjectGrant> };
  readonly system: boolean;
  readonly version: number;
}

const CAPABILITY_LABEL: Record<string, string> = {
  manageMetadata: 'Change objects, fields, flows and workflows',
  manageMembers: 'Invite and remove members',
  manageRoles: 'Define roles',
  manageConnections: 'Manage connections to other services',
  manageViews: 'Save views for everyone',
  useConnections: 'Use connections (the assistant, trying actions)',
};

const scopeText = (s: Scope | undefined): string => (s === 'all' ? 'all' : s === 'own' ? 'own' : 'none');

/** What a role grants, in one line per object. */
function summary(role: Role, objectLabel: (k: string) => string, fieldLabel: (k: string, field: string) => string): string[] {
  return Object.entries(role.grants.objects).map(([k, g]) => {
    const parts = [
      // An object named only for what it hides gets its rights from "Every object".
      g.read !== undefined || (g.hide ?? []).length === 0 ? `read ${scopeText(g.read)}` : '',
      g.create === true ? 'create' : '',
      g.update !== undefined ? `edit ${g.update}` : '',
      g.delete !== undefined ? `delete ${g.delete}` : '',
      g.hide !== undefined && g.hide.length > 0 ? `does not see ${g.hide.map((f) => fieldLabel(k, f)).join(', ')}` : '',
    ].filter(Boolean);
    return `${k === '*' ? 'Every object' : objectLabel(k)}: ${parts.join(', ')}`;
  });
}

export function Roles(): ReactElement {
  const { meta, can } = useWorkspace();
  const roles = useRead<Role[]>('roles.list');
  const remove = useWrite<{ key: string }>('roles.remove');
  const [editing, setEditing] = useState<Role | 'new'>();
  const manage = can('manageRoles');
  const objectLabel = (k: string): string => meta.object(k)?.props.labelPlural ?? k;
  const fieldLabel = (k: string, field: string): string => meta.fields(k).find((f) => f.props.key === field)?.props.label ?? field;
  return (
    <Section
      title="Roles"
      actions={
        manage ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing('new');
            }}
          >
            New role
          </Button>
        ) : undefined
      }
    >
      {roles.error ? <ErrorNote error={roles.error} /> : null}
      {remove.error ? <ErrorNote error={remove.error} /> : null}
      {roles.isLoading ? (
        <Loading label="Loading roles">
          <RowsSkeleton rows={4} end={manage ? 1 : 0} className="border-b border-rule py-3" />
        </Loading>
      ) : null}
      <ul>
        {(roles.data ?? []).map((r) => (
          <li key={r.key} className="flex flex-wrap items-start justify-between gap-3 border-b border-rule py-3">
            <div className="min-w-0">
              <p className="font-medium">
                {r.label} {r.system ? <StatusBadge>Built in</StatusBadge> : null}
              </p>
              {r.description !== '' ? <p className="text-sm text-ink-muted">{r.description}</p> : null}
              <ul className="mt-1 text-sm text-ink-muted">
                {r.grants.capabilities.map((c) => (
                  <li key={c}>{CAPABILITY_LABEL[c] ?? c}</li>
                ))}
                {summary(r, objectLabel, fieldLabel).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            {manage && !r.system ? (
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditing(r);
                  }}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    remove.mutate({ key: r.key });
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {editing !== undefined ? (
        <RoleEditor
          role={editing === 'new' ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
    </Section>
  );
}

const scopeOptions = [
  { value: 'none', label: 'None' },
  { value: 'own', label: 'Their own' },
  { value: 'all', label: 'All' },
];

function RoleEditor({ role, onClose }: { role: Role | undefined; onClose: () => void }): ReactElement {
  const { meta } = useWorkspace();
  const define = useWrite<{ role: Omit<Role, 'system' | 'version'>; version?: number }>('roles.define');
  const toast = useToast();
  const [key, setKey] = useState(role?.key ?? '');
  const [label, setLabel] = useState(role?.label ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [caps, setCaps] = useState<string[]>(role?.grants.capabilities ?? []);
  const [objects, setObjects] = useState<Record<string, ObjectGrant>>(role?.grants.objects ?? {});
  /** The object whose fields are being chosen. */
  const [choosing, setChoosing] = useState<string>();
  // Lists kept out of the menu too: whoever takes an order has to be let into its lines.
  const keys = ['*', ...meta.allObjects().map((o) => o.props.key)];
  const setGrant = (k: string, g: ObjectGrant): void => {
    const clean: ObjectGrant = Object.fromEntries(
      Object.entries(g).filter(([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0)),
    );
    const { [k]: _old, ...rest } = objects;
    setObjects(Object.keys(clean).length > 0 ? { ...rest, [k]: clean } : rest);
  };
  const scopeSelect = (k: string, action: 'read' | 'update' | 'delete'): ReactElement => (
    <OptionSelect
      aria-label={`${action} ${k}`}
      value={objects[k]?.[action] ?? 'none'}
      options={scopeOptions}
      onValueChange={(v) => {
        setGrant(k, { ...objects[k], [action]: v === 'none' ? undefined : (v as Scope) });
      }}
    />
  );
  return (
    <SimpleDialog
      open
      wide
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={role ? `Edit ${role.label}` : 'New role'}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={define.isPending}
            onClick={() => {
              define.mutate(
                { role: { key, label, description, grants: { capabilities: caps, objects } }, ...(role ? { version: role.version } : {}) },
                {
                  onSuccess: () => {
                    toast({ tone: 'settled', message: 'Role saved' });
                    onClose();
                  },
                },
              );
            }}
          >
            Save role
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name">
            {(p) => (
              <Input
                {...p}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Key" hint="Lowercase letters, digits and _. Cannot change later.">
            {(p) => (
              <Input
                {...p}
                disabled={role !== undefined}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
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
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Workspace abilities</legend>
          {Object.entries(CAPABILITY_LABEL).map(([c, text]) => (
            <label key={c} className="inline-flex items-center gap-2">
              <Checkbox
                checked={caps.includes(c)}
                onCheckedChange={(v) => {
                  setCaps(v === true ? [...caps, c] : caps.filter((x) => x !== c));
                }}
              />
              {text}
            </label>
          ))}
        </fieldset>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <caption className="mb-1 text-left text-sm font-medium">Records</caption>
            <thead>
              <tr className="border-b border-rule-strong text-sm text-ink-muted">
                <th className="py-1.5 pr-2 font-medium">Object</th>
                <th className="px-2 font-medium">Read</th>
                <th className="px-2 font-medium">Create</th>
                <th className="px-2 font-medium">Edit</th>
                <th className="px-2 font-medium">Delete</th>
                <th className="px-2 font-medium">Fields</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const hidden = objects[k]?.hide ?? [];
                return (
                  <Fragment key={k}>
                    <tr className="border-b border-rule">
                      <th scope="row" className="py-1.5 pr-2 font-normal">
                        {k === '*' ? 'Every object (also new ones)' : (meta.object(k)?.props.labelPlural ?? k)}
                      </th>
                      <td className="w-32 px-2">{scopeSelect(k, 'read')}</td>
                      <td className="px-2 text-center">
                        <Checkbox
                          aria-label={`create ${k}`}
                          checked={objects[k]?.create === true}
                          onCheckedChange={(v) => {
                            setGrant(k, { ...objects[k], create: v === true });
                          }}
                        />
                      </td>
                      <td className="w-32 px-2">{scopeSelect(k, 'update')}</td>
                      <td className="w-32 px-2">{scopeSelect(k, 'delete')}</td>
                      <td className="px-2">
                        {k === '*' ? null : (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-expanded={choosing === k}
                            aria-label={`Fields of ${meta.object(k)?.props.labelPlural ?? k}: ${hidden.length === 0 ? 'all shown' : `${String(hidden.length)} hidden`}`}
                            onClick={() => {
                              setChoosing(choosing === k ? undefined : k);
                            }}
                          >
                            {hidden.length === 0 ? 'All shown' : `${String(hidden.length)} hidden`}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {choosing === k ? (
                      <tr className="border-b border-rule bg-sunken/50">
                        <td colSpan={6} className="px-3 py-3">
                          <fieldset>
                            <legend className="mb-2 text-sm text-ink-muted">
                              Untick what this role must not see. It is left out everywhere: lists, search, reports, files, history and
                              exports.
                            </legend>
                            <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                              {meta.fields(k).map((f) => (
                                <label key={f.props.key} className="flex items-center gap-2.5 text-sm">
                                  <Checkbox
                                    checked={!hidden.includes(f.props.key)}
                                    onCheckedChange={(on) => {
                                      setGrant(k, {
                                        ...objects[k],
                                        hide: on === true ? hidden.filter((x) => x !== f.props.key) : [...hidden, f.props.key],
                                      });
                                    }}
                                  />
                                  {f.props.label}
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {define.error ? <ErrorNote error={define.error} /> : null}
      </div>
    </SimpleDialog>
  );
}
