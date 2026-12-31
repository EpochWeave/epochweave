import { Button, FormField, Input, LedgerTable, OptionSelect, SimpleDialog, useToast, BoxSkeleton } from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';

interface Member {
  readonly user: { id: string; email: string; displayName: string };
  readonly role: string;
}
interface RoleSummary {
  readonly key: string;
  readonly label: string;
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
