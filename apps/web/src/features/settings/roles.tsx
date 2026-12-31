import { Button, Loading, RowsSkeleton, StatusBadge } from '@ew/ui/components';
import { EyeOff, Plus } from 'lucide-react';
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { RoleEditor } from './role-editor';
import { CAPABILITY_LABEL, EVERY, grantText, type Role } from './role-grants';

/** Stands in the address for a role that is being made; no role can have this key. */
const NEW = '+';

/** What a role may do, one line per object, with the fields it does not see. */
function RoleSummary({ role }: { role: Role }): ReactElement {
  const { meta } = useWorkspace();
  const { capabilities, objects } = role.grants;
  return (
    <div className="mt-2 flex flex-col gap-1.5 text-sm text-ink-muted">
      <dl className="flex flex-col gap-1">
        {Object.entries(objects).map(([k, g]) => (
          <div key={k} className="flex flex-wrap gap-x-3">
            <dt className="w-32 shrink-0 text-ink">{k === EVERY ? 'Every object' : (meta.object(k)?.props.labelPlural ?? k)}</dt>
            <dd className="flex min-w-0 flex-1 basis-60 flex-wrap gap-x-3">
              {grantText(g) || 'As every object'}
              {(g.hide ?? []).length > 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <EyeOff aria-hidden className="size-3.5 shrink-0" />
                  <span>Does not see {(g.hide ?? []).map((f) => meta.field(k, f)?.props.label ?? f).join(', ')}</span>
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {capabilities.length === Object.keys(CAPABILITY_LABEL).length ? (
        <p>May do everything in the workspace’s setup</p>
      ) : capabilities.length > 0 ? (
        <p>{capabilities.map((c) => CAPABILITY_LABEL[c] ?? c).join('. ')}</p>
      ) : null}
    </div>
  );
}

export function Roles(): ReactElement {
  const { can } = useWorkspace();
  const roles = useRead<Role[]>('roles.list');
  const remove = useWrite<{ key: string }>('roles.remove');
  const [params, setParams] = useSearchParams();
  const editing = params.get('role');
  const edit = (key: string | undefined): void => {
    setParams(key === undefined ? {} : { role: key });
  };
  const manage = can('manageRoles');
  const list = roles.data ?? [];
  const role = list.find((r) => r.key === editing && !r.system);
  if (manage && (role !== undefined || editing === NEW))
    return (
      <RoleEditor
        key={editing}
        role={role}
        taken={list.map((r) => r.key)}
        onClose={() => {
          edit(undefined);
        }}
      />
    );
  return (
    <Section
      title="Roles"
      actions={
        manage ? (
          <Button
            size="sm"
            onClick={() => {
              edit(NEW);
            }}
          >
            <Plus aria-hidden />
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
        {list.map((r) => (
          <li key={r.key} className="flex flex-wrap items-start justify-between gap-3 border-b border-rule py-4">
            <div className="min-w-0 max-w-2xl flex-1">
              <p className="font-medium">
                {r.label} {r.system ? <StatusBadge>Built in</StatusBadge> : null}
              </p>
              {r.description !== '' ? <p className="text-sm text-ink-muted">{r.description}</p> : null}
              <RoleSummary role={r} />
            </div>
            {manage && !r.system ? (
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    edit(r.key);
                  }}
                >
                  Edit
                </Button>
                <ConfirmButton
                  label="Remove"
                  title={`Remove the role ${r.label}?`}
                  description="A role someone still has cannot be removed."
                  onConfirm={() => {
                    remove.mutate({ key: r.key });
                  }}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
