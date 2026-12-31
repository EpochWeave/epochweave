import { Button, FormField, Input, LedgerTable, OptionSelect, SimpleDialog, StatusBadge, useToast, BoxSkeleton } from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { formatMoment } from '../../shared/format/dates';

interface Member {
  readonly user: { id: string; email: string; displayName: string };
  readonly role: string;
}
interface RoleSummary {
  readonly key: string;
  readonly label: string;
}
interface Agent {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly lastUsedAt?: string;
}

export function Members(): ReactElement {
  const { can } = useWorkspace();
  const members = useRead<Member[]>('members.list');
  const roles = useRead<RoleSummary[]>('roles.list');
  const setRole = useWrite<{ userId: string; role: string }>('members.setRole');
  const remove = useWrite<{ userId: string }>('members.remove');
  const toast = useToast();
  const [inviting, setInviting] = useState(false);
  const manage = can('manageMembers');
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.key, label: r.label }));
  return (
    <Section
      title="Members"
      actions={
        manage ? (
          <Button
            size="sm"
            onClick={() => {
              setInviting(true);
            }}
          >
            <Plus aria-hidden />
            Invite someone
          </Button>
        ) : undefined
      }
    >
      {members.error ? <ErrorNote error={members.error} /> : null}
      {(setRole.error ?? remove.error) ? <ErrorNote error={setRole.error ?? remove.error} /> : null}
      <LedgerTable
        caption="Members"
        rows={members.data ?? []}
        rowKey={(m) => m.user.id}
        loading={members.isLoading}
        columns={[
          { key: 'name', label: 'Name', render: (m) => m.user.displayName },
          { key: 'email', label: 'Email', render: (m) => m.user.email },
          {
            key: 'role',
            label: 'Role',
            width: '12rem',
            skeleton: <BoxSkeleton className="h-8 w-full rounded-lg opacity-60" />,
            render: (m) =>
              manage ? (
                <OptionSelect
                  aria-label={`Role of ${m.user.displayName}`}
                  value={m.role}
                  options={roleOptions}
                  loading={roles.isLoading}
                  onValueChange={(role) => {
                    setRole.mutate(
                      { userId: m.user.id, role },
                      {
                        onSuccess: () => {
                          toast({ tone: 'settled', message: 'Role changed' });
                        },
                      },
                    );
                  }}
                />
              ) : (
                (roles.data?.find((r) => r.key === m.role)?.label ?? m.role)
              ),
          },
          ...(manage
            ? [
                {
                  key: 'remove',
                  label: '',
                  width: '6rem',
                  render: (m: Member) => (
                    <ConfirmButton
                      label="Remove"
                      title={`Remove ${m.user.displayName}?`}
                      description="They can no longer open this workspace. What they added stays, and you can invite them again."
                      onConfirm={() => {
                        remove.mutate(
                          { userId: m.user.id },
                          {
                            onSuccess: () => {
                              toast({ tone: 'settled', message: `${m.user.displayName} was removed` });
                            },
                          },
                        );
                      }}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {inviting ? (
        <InviteDialog
          roles={roleOptions}
          onClose={() => {
            setInviting(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function InviteDialog({ roles, onClose }: { roles: { value: string; label: string }[]; onClose: () => void }): ReactElement {
  const invite = useWrite<{ email: string; role: string }, { token: string; expiresAt: string }>('members.invite');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(roles.find((r) => r.value === 'member')?.value ?? roles[0]?.value ?? '');
  const link = invite.data ? `${window.location.origin}/invite/${invite.data.token}` : undefined;
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Invite someone"
      description="They join with the role you choose. You can change it later."
      actions={
        link === undefined ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={invite.isPending || email === ''}
              onClick={() => {
                invite.mutate({ email, role });
              }}
            >
              Create invitation
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Done</Button>
        )
      }
    >
      {link === undefined ? (
        <div className="flex flex-col gap-4">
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
          <FormField label="Role">{(p) => <OptionSelect {...p} value={role} onValueChange={setRole} options={roles} />}</FormField>
          {invite.error ? <ErrorNote error={invite.error} /> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p>Send this link to {email}. It works once and only for that address.</p>
          <Input
            readOnly
            value={link}
            aria-label="Invitation link"
            onFocus={(e) => {
              e.target.select();
            }}
          />
        </div>
      )}
    </SimpleDialog>
  );
}

export function Agents(): ReactElement {
  const { settings } = useWorkspace();
  const agents = useRead<Agent[]>('agents.list');
  const roles = useRead<RoleSummary[]>('roles.list');
  const create = useWrite<{ name: string; role: string }, { token: string }>('agents.create');
  const revoke = useWrite<{ agentId: string }>('agents.revoke');
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>();
  const when = (at?: string): string => (at === undefined ? '' : formatMoment(at, settings.timeZone, 'date'));
  return (
    <Section title="Agents">
      <p className="max-w-prose text-ink-muted">
        An agent is a token that AI tools and scripts use to act for you. It can do only what both its role and you may do.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-56">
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
        </div>
        <div className="w-44">
          <FormField label="Role">
            {(p) => (
              <OptionSelect
                {...p}
                value={role}
                onValueChange={setRole}
                placeholder="Choose"
                loading={roles.isLoading}
                options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.label }))}
              />
            )}
          </FormField>
        </div>
        <Button
          disabled={name === '' || role === undefined || create.isPending}
          onClick={() => {
            if (role !== undefined)
              create.mutate(
                { name, role },
                {
                  onSuccess: () => {
                    setName('');
                  },
                },
              );
          }}
        >
          Create agent
        </Button>
      </div>
      {create.error ? <ErrorNote error={create.error} /> : null}
      {create.data ? (
        <div className="flex flex-col gap-1 border-l-2 border-attention bg-attention-soft px-3 py-2">
          <p className="text-ink">Copy this token now. It is shown only once.</p>
          <Input
            readOnly
            value={create.data.token}
            aria-label="Agent token"
            className="font-mono"
            onFocus={(e) => {
              e.target.select();
            }}
          />
        </div>
      ) : null}
      <LedgerTable
        caption="Agents"
        rows={agents.data ?? []}
        rowKey={(a) => a.id}
        loading={agents.isLoading}
        empty="No agents yet."
        columns={[
          { key: 'name', label: 'Name', render: (a) => a.name },
          {
            key: 'role',
            label: 'Role',
            render: (a) => <StatusBadge>{roles.data?.find((r) => r.key === a.role)?.label ?? a.role}</StatusBadge>,
          },
          { key: 'used', label: 'Last used', render: (a) => when(a.lastUsedAt) || 'Never' },
          {
            key: 'revoke',
            label: '',
            width: '6rem',
            render: (a) => (
              <ConfirmButton
                label="Revoke"
                title={`Revoke ${a.name}?`}
                description="Whatever uses its token stops working at once. The token cannot be brought back."
                onConfirm={() => {
                  revoke.mutate({ agentId: a.id });
                }}
              />
            ),
          },
        ]}
      />
    </Section>
  );
}
