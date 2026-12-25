import { Button, Checkbox, FormField, Input, Label, SimpleDialog, StatusBadge, formatDateTime } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import type { StaffMember, StaffRole } from '../api';
import { useApi, useMe } from '../session';
import { ActionDialog, ErrorNote, Loading, PageHeader } from '../ui';

const ROLE: Record<StaffRole, { label: string; does: string }> = {
  owner: { label: 'Owner', does: 'everything, including staff' },
  reviewer: { label: 'Reviewer', does: 'module review and publishers' },
  support: { label: 'Support', does: 'clients, notes and support access' },
  operations: { label: 'Operations', does: 'clients, suspend and restore' },
};
const ROLES = Object.keys(ROLE) as StaffRole[];

function RolePicker({ value, onChange }: { value: StaffRole[]; onChange: (v: StaffRole[]) => void }): ReactElement {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">Roles</legend>
      {ROLES.map((r) => (
        <div key={r} className="flex items-start gap-2">
          <Checkbox
            id={`role-${r}`}
            checked={value.includes(r)}
            onCheckedChange={(c) => {
              onChange(c === true ? [...value, r] : value.filter((x) => x !== r));
            }}
          />
          <Label htmlFor={`role-${r}`} className="flex flex-col items-start gap-0 font-normal">
            <span className="text-ink">{ROLE[r].label}</span>
            <span className="text-[13px] text-ink-muted">{ROLE[r].does}</span>
          </Label>
        </div>
      ))}
    </fieldset>
  );
}

type Dialog =
  | { kind: 'invite' }
  | { kind: 'roles'; s: StaffMember }
  | { kind: 'suspend'; s: StaffMember }
  | { kind: 'restore'; s: StaffMember }
  | { kind: 'reset-two-factor'; s: StaffMember };

/** Staff of the console (owners only). Every change asks for a fresh code. */
export function Staff(): ReactElement {
  const api = useApi();
  const me = useMe();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['staff'], queryFn: () => api.staff() });
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [link, setLink] = useState<{ who: string; url: string } | undefined>(undefined);
  const close = (o: boolean) => {
    if (!o) setDialog(undefined);
  };
  const done = async (r: { staff: StaffMember; inviteLink?: string }) => {
    if (r.inviteLink !== undefined) setLink({ who: r.staff.name, url: r.inviteLink });
    await qc.invalidateQueries({ queryKey: ['staff'] });
  };
  const self = me.data?.staff.id;
  return (
    <>
      <PageHeader
        title="Staff"
        actions={
          <Button
            onClick={() => {
              setEmail('');
              setName('');
              setRoles([]);
              setDialog({ kind: 'invite' });
            }}
          >
            Invite staff
          </Button>
        }
      />
      <div className="flex flex-col gap-3 px-6 py-5">
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? <Loading /> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {(list.data ?? []).map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">
                  {s.name} <span className="font-normal text-ink-muted">{s.email}</span>
                </p>
                <p className="text-[13px] text-ink-muted">
                  {s.roles.map((r) => ROLE[r].label).join(', ')}
                  {s.lastSignInAt !== undefined ? `, last signed in ${formatDateTime(s.lastSignInAt)}` : ''}
                </p>
              </div>
              <StatusBadge tone={s.status === 'active' ? 'settled' : s.status === 'invited' ? 'attention' : 'refused'}>
                {s.status === 'active' ? 'Active' : s.status === 'invited' ? 'Invite sent' : 'Suspended'}
              </StatusBadge>
              {s.id !== self ? (
                <div className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRoles([...s.roles]);
                      setDialog({ kind: 'roles', s });
                    }}
                  >
                    Roles
                  </Button>
                  {s.status === 'suspended' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDialog({ kind: 'restore', s });
                      }}
                    >
                      Restore
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDialog({ kind: 'reset-two-factor', s });
                        }}
                      >
                        Reset two-factor
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDialog({ kind: 'suspend', s });
                        }}
                      >
                        Suspend
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <ActionDialog
        open={dialog?.kind === 'invite'}
        onOpenChange={close}
        title="Invite staff"
        description="You get a one-time link (24 hours) to send them. They set a password and add an authenticator app."
        confirm="Invite"
        code
        onConfirm={({ reason, code }) => api.inviteStaff({ email, name, roles, reason, code }).then(done)}
      >
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Email">
          {(p) => (
            <Input
              {...p}
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          )}
        </FormField>
        <RolePicker value={roles} onChange={setRoles} />
      </ActionDialog>
      {dialog !== undefined && dialog.kind !== 'invite' ? (
        <ActionDialog
          open
          onOpenChange={close}
          title={
            dialog.kind === 'roles'
              ? `Roles of ${dialog.s.name}`
              : dialog.kind === 'suspend'
                ? `Suspend ${dialog.s.name}?`
                : dialog.kind === 'restore'
                  ? `Restore ${dialog.s.name}?`
                  : `Reset two-factor for ${dialog.s.name}?`
          }
          description={
            dialog.kind === 'suspend'
              ? 'Their sessions end now and they cannot sign in.'
              : dialog.kind === 'roles'
                ? undefined
                : 'Their sessions end. You get a new link for them to set a password and add an authenticator again.'
          }
          confirm={
            dialog.kind === 'roles' ? 'Save roles' : dialog.kind === 'suspend' ? 'Suspend' : dialog.kind === 'restore' ? 'Restore' : 'Reset'
          }
          destructive={dialog.kind === 'suspend' || dialog.kind === 'reset-two-factor'}
          code
          onConfirm={({ reason, code }) =>
            api.staffAction(dialog.s.id, dialog.kind, { reason, code, ...(dialog.kind === 'roles' ? { roles } : {}) }).then(done)
          }
        >
          {dialog.kind === 'roles' ? <RolePicker value={roles} onChange={setRoles} /> : null}
        </ActionDialog>
      ) : null}
      <SimpleDialog
        open={link !== undefined}
        onOpenChange={(o) => {
          if (!o) setLink(undefined);
        }}
        title={`Link for ${link?.who ?? ''}`}
        description="Shown once. Send it to them privately; it works once, for 24 hours."
        actions={
          <Button
            onClick={() => {
              setLink(undefined);
            }}
          >
            Done
          </Button>
        }
      >
        <code className="block break-all rounded-control border border-hairline bg-sunken p-3 text-[13px]">{link?.url}</code>
        <Button variant="outline" className="mt-2" onClick={() => void navigator.clipboard.writeText(link?.url ?? '')}>
          Copy link
        </Button>
      </SimpleDialog>
    </>
  );
}
