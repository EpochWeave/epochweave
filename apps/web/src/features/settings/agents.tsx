import { Button, FormField, Input, LedgerTable, OptionSelect, SimpleDialog, StatusBadge } from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { formatMoment } from '../../shared/format/dates';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { CopyField } from '../../shared/ui/copy-field';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';

interface Agent {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly lastUsedAt?: string;
}

const LASTS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: 'A year' },
  { value: 'always', label: 'Until I revoke it' },
];
const DAY = 86_400_000;

export function Agents(): ReactElement {
  const { settings } = useWorkspace();
  const agents = useRead<Agent[]>('agents.list');
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  const revoke = useWrite<{ agentId: string }>('agents.revoke');
  const [open, setOpen] = useState<{ name: string; token?: string } | 'new'>();
  const [now] = useState(Date.now);
  const day = (at: string): string => formatMoment(at, settings.timeZone, 'date');
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.key, label: r.label }));
  const close = (): void => {
    setOpen(undefined);
  };
  return (
    <Section
      title="Agents"
      actions={
        <Button
          size="sm"
          onClick={() => {
            setOpen('new');
          }}
        >
          <Plus aria-hidden />
          New agent
        </Button>
      }
    >
      <p className="max-w-prose text-ink-muted">
        An agent lets an AI app or a script work here for you. It can do only what both its role and you may do.
      </p>
      {(agents.error ?? revoke.error) ? <ErrorNote error={agents.error ?? revoke.error} /> : null}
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
          { key: 'used', label: 'Last used', render: (a) => (a.lastUsedAt === undefined ? 'Never' : day(a.lastUsedAt)) },
          {
            key: 'expires',
            label: 'Key works until',
            render: (a) =>
              a.expiresAt === undefined ? (
                'You revoke it'
              ) : Date.parse(a.expiresAt) <= now ? (
                <span className="text-destructive">Ended {day(a.expiresAt)}</span>
              ) : (
                day(a.expiresAt)
              ),
          },
          {
            key: 'actions',
            label: '',
            width: '12rem',
            render: (a) => (
              <div className="flex justify-end gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen({ name: a.name });
                  }}
                >
                  Connect
                </Button>
                <ConfirmButton
                  label="Revoke"
                  title={`Revoke ${a.name}?`}
                  description="Whatever uses its key stops working at once. The key cannot be brought back."
                  onConfirm={() => {
                    revoke.mutate({ agentId: a.id });
                  }}
                />
              </div>
            ),
          },
        ]}
      />
      {open === 'new' ? (
        <NewAgent
          roles={roleOptions}
          loading={roles.isLoading}
          onClose={close}
          onCreated={(name, token) => {
            setOpen({ name, token });
          }}
        />
      ) : open ? (
        <Connect {...open} onClose={close} />
      ) : null}
    </Section>
  );
}

function NewAgent({
  roles,
  loading,
  onClose,
  onCreated,
}: {
  roles: readonly { value: string; label: string }[];
  loading: boolean;
  onClose: () => void;
  onCreated: (name: string, token: string) => void;
}): ReactElement {
  const create = useWrite<{ name: string; role: string; expiresAt?: string }, { token: string }>('agents.create');
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>();
  const [lasts, setLasts] = useState('90');
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="New agent"
      description="Make one for each AI app or script, so that you can stop one without the others."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={name.trim() === '' || role === undefined || create.isPending}
            onClick={() => {
              if (role === undefined) return;
              create.mutate(
                {
                  name: name.trim(),
                  role,
                  ...(lasts === 'always' ? {} : { expiresAt: new Date(Date.now() + Number(lasts) * DAY).toISOString() }),
                },
                {
                  onSuccess: (r) => {
                    onCreated(name.trim(), r.token);
                  },
                },
              );
            }}
          >
            Create agent
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Name" hint="Such as the app that will use it">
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
        <FormField label="Role" hint="Choose Viewer for an app that should only read">
          {(p) => <OptionSelect {...p} value={role} onValueChange={setRole} placeholder="Choose" loading={loading} options={roles} />}
        </FormField>
        <FormField label="Its key works for">
          {(p) => <OptionSelect {...p} value={lasts} onValueChange={setLasts} options={LASTS} />}
        </FormField>
        {create.error ? <ErrorNote error={create.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

/** What an AI app asks for to connect. The key is there only right after it was made. */
function Connect({ name, token, onClose }: { name: string; token?: string; onClose: () => void }): ReactElement {
  const { id } = useWorkspace();
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Connect ${name}`}
      description={
        token === undefined
          ? 'Its key was shown once, when it was made. If you no longer have it, revoke this agent and make a new one.'
          : 'Copy the key now. It is not shown again.'
      }
      actions={<Button onClick={onClose}>Done</Button>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <CopyField label="Address" value={`${window.location.origin}/v1/workspaces/${id}/mcp`} />
        {token !== undefined ? <CopyField label="Key" value={token} /> : null}
        <div className="text-sm">
          <p className="font-medium text-ink">In the AI app</p>
          <ol className="mt-1.5 flex list-decimal flex-col gap-1.5 pl-5 text-ink-muted">
            <li>Add a custom connector, also called a remote MCP server, and give it the address.</li>
            <li>
              Choose to sign in with a request header, not with an account. Name the header <code className="text-ink">Authorization</code>{' '}
              and give it the value <code className="text-ink">Bearer</code>, a space, and the key.
            </li>
            <li>Ask it something about your records. “Last used” here then shows today.</li>
          </ol>
        </div>
      </div>
    </SimpleDialog>
  );
}
