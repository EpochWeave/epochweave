import { Button, FormField, Input, StatusBadge, formatDate } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { Publisher } from '../api';
import { useApi, useMe } from '../session';
import { ActionDialog, ErrorNote, Facts, Loading, LogList, PageHeader, Section } from '../ui';
import { VersionList } from './modules';

function PublisherBadge({ p }: { p: Publisher }): ReactElement {
  if (p.suspended) return <StatusBadge tone="refused">Suspended</StatusBadge>;
  if (p.verified) return <StatusBadge tone="settled">Verified</StatusBadge>;
  return <StatusBadge>Community</StatusBadge>;
}

/** Publishers: invited by staff, verified by two reviewers. */
export function Publishers(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ['publishers'], queryFn: () => api.publishers() });
  const [inviting, setInviting] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  return (
    <>
      <PageHeader
        title="Publishers"
        actions={
          <Button
            onClick={() => {
              setInviting(true);
            }}
          >
            Invite a publisher
          </Button>
        }
      />
      <div className="flex flex-col gap-3 px-6 py-5">
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? <Loading /> : null}
        {list.data?.length === 0 ? <p className="text-sm text-ink-muted">No publishers yet.</p> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {(list.data ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
              <Link to={`/publishers/${p.id}`} className="font-medium text-ink hover:underline">
                {p.name}
              </Link>
              <PublisherBadge p={p} />
              <span className="text-ink-muted">
                {p.members.map((m) => m.email).join(', ')}, {p.keys.filter((k) => !k.revoked).length} active keys
              </span>
            </li>
          ))}
        </ul>
      </div>
      <ActionDialog
        open={inviting}
        onOpenChange={setInviting}
        title="Invite a publisher"
        description="Its first member must already have an EpochWeave account. They add a signing key and get a publishing token in their app."
        confirm="Invite"
        onConfirm={({ reason }) => api.invitePublisher(name, email, reason).then((r) => navigate(`/publishers/${r.publisher.id}`))}
      >
        <FormField label="Publisher name">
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
        <FormField label="First member's email">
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
      </ActionDialog>
    </>
  );
}

type Dialog = { kind: 'endorse' | 'unverify' | 'suspend' | 'restore' } | { kind: 'revoke'; keyId: string };

export function PublisherPage(): ReactElement {
  const { id = '' } = useParams();
  const api = useApi();
  const me = useMe();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['publisher', id], queryFn: () => api.publisher(id) });
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  const done = () => qc.invalidateQueries({ queryKey: ['publisher', id] });
  if (data.isLoading) return <Loading />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { publisher: p, versions, activity } = data.data;
  const vouched = activity.some((e) => e.action === 'publisher.endorse' && e.staffId === me.data?.staff.id);
  const close = (o: boolean) => {
    if (!o) setDialog(undefined);
  };
  return (
    <>
      <PageHeader
        context={
          <Link to="/publishers" className="hover:text-ink hover:underline">
            Publishers
          </Link>
        }
        title={p.name}
        actions={
          <>
            {p.verified ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog({ kind: 'unverify' });
                }}
              >
                Take verification away
              </Button>
            ) : !vouched ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog({ kind: 'endorse' });
                }}
              >
                Vouch for this publisher
              </Button>
            ) : null}
            {p.suspended ? (
              <Button
                onClick={() => {
                  setDialog({ kind: 'restore' });
                }}
              >
                Restore
              </Button>
            ) : (
              <Button
                variant="destructive"
                onClick={() => {
                  setDialog({ kind: 'suspend' });
                }}
              >
                Suspend
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-8 px-6 py-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-8">
          <Section title="Facts">
            <Facts
              items={[
                ['Label', <PublisherBadge key="b" p={p} />],
                ['Vouched for by', p.verified ? 'Two reviewers' : `${String(p.endorsements)} of 2 reviewers`],
                ['Members', p.members.map((m) => `${m.name} (${m.email})`).join(', ')],
                ...(p.suspended ? [['Suspended', p.suspended.reason] as [string, string]] : []),
              ]}
            />
          </Section>
          <Section title="Signing keys">
            {p.keys.length === 0 ? <p className="text-sm text-ink-muted">No keys yet.</p> : null}
            <ul className="flex flex-col divide-y divide-hairline text-sm">
              {p.keys.map((k) => (
                <li key={k.keyId} className="flex flex-wrap items-center gap-3 py-2">
                  <code className="text-[13px]">{k.keyId}</code>
                  <span className="text-ink-muted">added {formatDate(k.addedAt.slice(0, 10))}</span>
                  {k.revoked ? (
                    <StatusBadge tone="refused">Revoked</StatusBadge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDialog({ kind: 'revoke', keyId: k.keyId });
                      }}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Versions">
            <VersionList versions={versions} empty="Nothing uploaded yet." />
          </Section>
        </div>
        <Section title="What staff did">
          <LogList entries={activity} />
        </Section>
      </div>
      <ActionDialog
        open={dialog?.kind === 'endorse'}
        onOpenChange={close}
        title={`Vouch for ${p.name}?`}
        description="A second, different reviewer has to vouch too before it shows as verified."
        confirm="Vouch"
        onConfirm={({ reason }) => api.publisherAction(p.id, 'endorse', reason).then(done)}
      />
      <ActionDialog
        open={dialog?.kind === 'unverify'}
        onOpenChange={close}
        title={`Take verification away from ${p.name}?`}
        description="Its modules show as community. Two reviewers have to vouch again to verify it."
        confirm="Take it away"
        destructive
        onConfirm={({ reason }) => api.publisherAction(p.id, 'unverify', reason).then(done)}
      />
      <ActionDialog
        open={dialog?.kind === 'suspend'}
        onOpenChange={close}
        title={`Suspend ${p.name}?`}
        description="It cannot upload. Its approved versions stay installed and listed until you pull them."
        confirm="Suspend"
        code
        destructive
        onConfirm={({ reason, code }) => api.publisherAction(p.id, 'suspend', reason, code).then(done)}
      />
      <ActionDialog
        open={dialog?.kind === 'restore'}
        onOpenChange={close}
        title={`Restore ${p.name}?`}
        confirm="Restore"
        onConfirm={({ reason }) => api.publisherAction(p.id, 'restore', reason).then(done)}
      />
      <ActionDialog
        open={dialog?.kind === 'revoke'}
        onOpenChange={close}
        title="Revoke this key?"
        description="Packages signed with it are refused from now on. Versions already approved are unaffected."
        confirm="Revoke key"
        code
        destructive
        onConfirm={({ reason, code }) =>
          dialog?.kind === 'revoke' ? api.revokeKey(p.id, dialog.keyId, reason, code).then(done) : Promise.resolve()
        }
      />
    </>
  );
}
