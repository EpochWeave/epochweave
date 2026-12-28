import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Input,
  Label,
  SimpleDialog,
  Loading,
  TextSkeleton,
  BoxSkeleton,
  skeletonWidth,
  times,
} from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, MoreHorizontal, Pause, Play, Plus, UserCog } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { StaffMember, StaffRole } from '../api';
import { ConfirmDialog, ErrorNote, ListHeader, PersonAvatar, Pill, when } from '../kit';
import { useApi, useMe } from '../session';

const ROLE: Record<StaffRole, { label: string; does: string }> = {
  owner: { label: 'Owner', does: 'Everything, including staff and the whole action log' },
  reviewer: { label: 'Reviewer', does: 'Module review, publishers, featured modules' },
  support: { label: 'Support', does: 'Clients, staff notes, asking for support access' },
  operations: { label: 'Operations', does: 'Clients, suspending and restoring workspaces' },
};
const ROLES = Object.keys(ROLE) as StaffRole[];

function RolePicker({ value, onChange }: { value: StaffRole[]; onChange: (v: StaffRole[]) => void }): ReactElement {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium text-ink">Roles</legend>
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

/** A group of rows in one panel, as on the product's settings pages. */
function Group({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactElement | ReactElement[];
}): ReactElement {
  return (
    <section className="flex max-w-[980px] flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {description !== undefined ? <p className="text-[13.5px] text-ink-muted">{description}</p> : null}
      </div>
      <div className="divide-y divide-hairline rounded-xl border border-hairline bg-surface">{children}</div>
    </section>
  );
}

function statusOf(s: StaffMember): ReactElement {
  if (s.status === 'active') return <Pill tone="settled">Active</Pill>;
  if (s.status === 'invited') return <Pill tone="attention">Invite sent</Pill>;
  return <Pill tone="refused">Suspended</Pill>;
}

type Dialog =
  | { kind: 'invite' }
  | { kind: 'roles'; s: StaffMember }
  | { kind: 'suspend'; s: StaffMember }
  | { kind: 'restore'; s: StaffMember }
  | { kind: 'reset-two-factor'; s: StaffMember };

/** Staff of the console (owners only), laid out like settings. Every change asks for a fresh code. */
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
  const line = (s: StaffMember): string => {
    if (s.status === 'suspended') return 'Suspended';
    if (s.status === 'invited') return 'Link sent, works for 24 hours';
    return s.lastSignInAt !== undefined
      ? `Signed in ${when(s.lastSignInAt).toLowerCase() === 'yesterday' ? 'yesterday' : when(s.lastSignInAt)}`
      : 'Not signed in yet';
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-hairline">
        <ListHeader
          title="Staff"
          actions={
            <Button
              className="h-9 rounded-[9px] pl-3 pr-3.5 font-semibold"
              onClick={() => {
                setEmail('');
                setName('');
                setRoles([]);
                setDialog({ kind: 'invite' });
              }}
            >
              <Plus aria-hidden />
              Invite staff
            </Button>
          }
        />
      </div>
      <div className="flex w-full flex-col gap-8 px-6 pb-16 pt-6 md:px-10">
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? (
          <Group
            title="People"
            description="Everyone signs in with a password and an authenticator app. Every change here asks for a fresh code."
          >
            <Loading label="Loading staff" className="divide-y divide-hairline">
              {times(4).map((n) => (
                <div
                  key={n}
                  className="grid items-center gap-x-4 gap-y-2 px-[18px] py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_112px_186px]"
                >
                  <div className="flex items-center gap-2.5">
                    <BoxSkeleton className="size-9 rounded-full" />
                    <div className="min-w-0 flex-1">
                      <TextSkeleton className={skeletonWidth(n)} />
                      <TextSkeleton className="w-40 opacity-60" />
                    </div>
                  </div>
                  <div>
                    <TextSkeleton className="w-24" />
                    <TextSkeleton className="w-32 opacity-60" />
                  </div>
                  <BoxSkeleton className="h-6 w-16 rounded-full" />
                  <BoxSkeleton className="ml-auto h-[30px] w-32 rounded-lg opacity-60" />
                </div>
              ))}
            </Loading>
          </Group>
        ) : (
          <Group
            title="People"
            description="Everyone signs in with a password and an authenticator app. Every change here asks for a fresh code."
          >
            {(list.data ?? []).map((s) => (
              <div
                key={s.id}
                className="grid items-center gap-x-4 gap-y-2 px-[18px] py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_112px_186px]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <PersonAvatar name={s.name} size="lg" staff={s.id === self} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold text-ink">{s.name}</span>
                    <span className="truncate text-[13px] text-ink-muted">{s.email}</span>
                  </span>
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-ink">{s.roles.map((r) => ROLE[r].label).join(', ')}</span>
                  <span className="truncate text-[12.5px] text-ink-muted">{line(s)}</span>
                </span>
                {statusOf(s)}
                <span className="flex justify-end gap-1.5">
                  {s.id === self ? (
                    <span className="text-[13px] text-ink-muted">You</span>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        className="h-[30px] rounded-lg px-2.5 font-medium"
                        onClick={() => {
                          setRoles([...s.roles]);
                          setDialog({ kind: 'roles', s });
                        }}
                      >
                        Change roles
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label={`More for ${s.name}`}
                            className="size-[30px] rounded-lg text-ink-muted"
                          >
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          {s.status === 'suspended' ? (
                            <DropdownMenuItem
                              onSelect={() => {
                                setDialog({ kind: 'restore', s });
                              }}
                            >
                              <Play aria-hidden />
                              Restore
                            </DropdownMenuItem>
                          ) : (
                            <>
                              <DropdownMenuItem
                                onSelect={() => {
                                  setDialog({ kind: 'reset-two-factor', s });
                                }}
                              >
                                <KeyRound aria-hidden />
                                Reset two-factor
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-refused"
                                onSelect={() => {
                                  setDialog({ kind: 'suspend', s });
                                }}
                              >
                                <Pause aria-hidden />
                                Suspend
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </span>
              </div>
            ))}
          </Group>
        )}
        <Group title="What each role can do">
          {ROLES.map((r) => (
            <div key={r} className="grid gap-x-4 gap-y-0.5 px-[18px] py-2.5 sm:grid-cols-[140px_minmax(0,1fr)]">
              <span className="font-semibold text-ink">{ROLE[r].label}</span>
              <span className="text-neutral-ink">{ROLE[r].does}</span>
            </div>
          ))}
        </Group>
      </div>
      <ConfirmDialog
        open={dialog?.kind === 'invite'}
        onOpenChange={close}
        title="Invite staff"
        description="You get a one-time link (24 hours) to send them. They set a password and add an authenticator app."
        confirm="Invite"
        confirmIcon={Plus}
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
      </ConfirmDialog>
      {dialog !== undefined && dialog.kind !== 'invite' ? (
        <ConfirmDialog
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
          confirmIcon={dialog.kind === 'roles' ? UserCog : dialog.kind === 'suspend' ? Pause : dialog.kind === 'restore' ? Play : KeyRound}
          destructive={dialog.kind === 'suspend' || dialog.kind === 'reset-two-factor'}
          code
          onConfirm={({ reason, code }) =>
            api.staffAction(dialog.s.id, dialog.kind, { reason, code, ...(dialog.kind === 'roles' ? { roles } : {}) }).then(done)
          }
        >
          {dialog.kind === 'roles' ? <RolePicker value={roles} onChange={setRoles} /> : null}
        </ConfirmDialog>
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
            className="h-9 rounded-[9px] px-3.5 font-semibold"
            onClick={() => {
              setLink(undefined);
            }}
          >
            Done
          </Button>
        }
      >
        <code className="block break-all rounded-[9px] border border-hairline bg-sunken p-3 text-[13px]">{link?.url}</code>
        <Button
          variant="outline"
          className="mt-2 h-9 rounded-[9px] px-3 font-medium"
          onClick={() => {
            void navigator.clipboard.writeText(link?.url ?? '');
          }}
        >
          <Copy aria-hidden />
          Copy link
        </Button>
      </SimpleDialog>
    </div>
  );
}
