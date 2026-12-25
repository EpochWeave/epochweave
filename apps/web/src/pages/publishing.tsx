import {
  Button,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  Label,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  formatDate,
  useToast,
} from '@ew/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { ModulePermissionsInfo, PublisherInfo, RegistryVersion } from '../api/client';
import { useSession } from '../app/session';
import { ErrorNote, Loading } from '../app/ui';
import { useWorkspace } from '../app/workspace';
import { SettingsGroup } from './settings/rows';

const STATUS: Record<RegistryVersion['status'], { label: string; tone: 'neutral' | 'settled' | 'attention' | 'refused' }> = {
  waiting: { label: 'Waiting for review', tone: 'attention' },
  approved: { label: 'Approved', tone: 'settled' },
  rejected: { label: 'Rejected', tone: 'refused' },
  pulled: { label: 'Pulled', tone: 'refused' },
};

/** What a module may do, in words (ADR 0030). */
export function PermissionList({ permissions }: { permissions: ModulePermissionsInfo }): ReactElement {
  const items = [
    ...(permissions.objects.length > 0 ? [`Adds ${permissions.objects.join(', ')}`] : []),
    ...(permissions.changes.length > 0 ? [`Changes other modules: ${permissions.changes.join(', ')}`] : []),
    ...permissions.extensions.map(
      (x) =>
        `Runs its own code at ${x.point}${x.object ? ` on ${x.object}` : ''}${x.reads.length > 0 ? `, reading ${x.reads.join(', ')}` : ''}`,
    ),
    ...(permissions.requires.length > 0 ? [`Needs ${permissions.requires.join(', ')}`] : []),
    ...(permissions.listens.length > 0 ? [`Listens to ${permissions.listens.join(', ')}`] : []),
  ];
  return (
    <ul aria-label="What it may do" className="flex list-disc flex-col gap-1 pl-5 text-[13.5px] text-ink">
      {items.length === 0 ? <li>Nothing beyond its own settings</li> : items.map((i) => <li key={i}>{i}</li>)}
    </ul>
  );
}

/**
 * Publishing (ADR 0030): for publishers, their keys, tokens and versions; for reviewers, the queue.
 * Account-level, opened from the menu; nothing here belongs to the workspace.
 */
export function Publishing(): ReactElement {
  const { id } = useWorkspace();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['registry-me'], queryFn: () => api.registryMe() });
  const reviewer = me.data?.reviewer === true;
  const publishers = me.data?.publishers ?? [];
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-col gap-1.5 border-b border-hairline px-6 pt-2.5 pb-3">
        <nav aria-label="Breadcrumb" className="flex min-h-[26px] items-center gap-1.5 text-xs text-ink-muted">
          <Link to={`/w/${id}/settings/modules`} className="hover:text-ink hover:underline">
            Modules
          </Link>
          <span aria-hidden>/</span>
          <span className="truncate text-ink">Publishing</span>
        </nav>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Publishing</h1>
      </header>
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-8 px-6 pt-6 pb-16 md:px-10">
        {me.error ? <ErrorNote error={me.error} /> : null}
        {me.isLoading ? (
          <Loading />
        ) : !reviewer && publishers.length === 0 ? (
          <EmptyState title="You don't publish modules yet">
            Publishing is by invitation for now. Ask us to make a publisher for your company; then you sign and upload modules with the
            ew-module command.
          </EmptyState>
        ) : (
          <Tabs defaultValue={reviewer ? 'review' : 'modules'} className="gap-6">
            <TabsList variant="line" className="w-full justify-start gap-4 border-b border-hairline">
              {reviewer ? <TabsTrigger value="review">Review</TabsTrigger> : null}
              {publishers.length > 0 ? <TabsTrigger value="modules">Your modules</TabsTrigger> : null}
              {publishers.length > 0 ? <TabsTrigger value="keys">Keys and tokens</TabsTrigger> : null}
              {reviewer ? <TabsTrigger value="publishers">Publishers</TabsTrigger> : null}
            </TabsList>
            {reviewer ? (
              <TabsContent value="review">
                <ReviewQueue />
              </TabsContent>
            ) : null}
            <TabsContent value="modules">
              <MyVersions />
            </TabsContent>
            <TabsContent value="keys" className="flex flex-col gap-8">
              {publishers.map((p) => (
                <PublisherKeys key={p.id} publisher={p} />
              ))}
            </TabsContent>
            {reviewer ? (
              <TabsContent value="publishers">
                <NewPublisher />
              </TabsContent>
            ) : null}
          </Tabs>
        )}
      </div>
    </div>
  );
}

function VersionRow({ v, actions }: { v: RegistryVersion; actions?: ReactElement }): ReactElement {
  const [open, setOpen] = useState(false);
  const errors = v.report.issues.filter((i) => i.severity === 'error');
  const warnings = v.report.issues.filter((i) => i.severity === 'warning');
  return (
    <div className="flex flex-col gap-3 px-[18px] py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-ink">
            {v.name} <span className="text-ink-muted tabular-nums">{v.version}</span>
          </p>
          <p className="text-[13px] text-ink-muted">
            {v.publisher}, uploaded {formatDate(v.uploadedAt.slice(0, 10))}
          </p>
        </div>
        <StatusBadge tone={STATUS[v.status].tone}>{STATUS[v.status].label}</StatusBadge>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Less' : 'Details'}
        </Button>
        {actions}
      </div>
      {v.reason ? <p className="text-[13.5px] text-ink">Reason: {v.reason}</p> : null}
      {open ? (
        <div className="flex flex-col gap-3 rounded-lg bg-ink/[0.03] p-4">
          <PermissionList permissions={v.permissions} />
          <p className="text-[13px] text-ink-muted">
            Checks: {errors.length === 0 ? 'passed' : `${errors.length} problems`}
            {warnings.length > 0 ? `, ${warnings.length} warnings` : ''}. Digest {v.digest.slice(7, 19)}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function ReviewQueue(): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<RegistryVersion['status']>('waiting');
  const queue = useQuery({ queryKey: ['review', status], queryFn: () => api.reviewQueue(status) });
  const [asking, setAsking] = useState<{ v: RegistryVersion; action: 'reject' | 'pull' }>();
  const act = useMutation({
    mutationFn: (x: { v: RegistryVersion; action: 'approve' | 'reject' | 'pull'; reason?: string }) =>
      api.review(x.v.key, x.v.version, x.action, x.reason),
    onSuccess: async (_r, x) => {
      toast({
        tone: 'settled',
        message: `${x.v.name} ${x.v.version}: ${x.action === 'approve' ? 'approved' : x.action === 'reject' ? 'rejected' : 'pulled'}`,
      });
      setAsking(undefined);
      await qc.invalidateQueries({ queryKey: ['review'] });
    },
  });
  const rows = queue.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {(['waiting', 'approved', 'rejected', 'pulled'] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? 'default' : 'outline'}
            aria-pressed={status === s}
            onClick={() => {
              setStatus(s);
            }}
          >
            {STATUS[s].label}
          </Button>
        ))}
      </div>
      {(queue.error ?? act.error) ? <ErrorNote error={queue.error ?? act.error} /> : null}
      {queue.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState title={status === 'waiting' ? 'Nothing waits for review' : `Nothing ${STATUS[status].label.toLowerCase()}`} />
      ) : (
        <SettingsGroup title="Versions">
          {rows.map((v) => (
            <VersionRow
              key={`${v.key}@${v.version}`}
              v={v}
              actions={
                v.status === 'waiting' ? (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() => {
                        act.mutate({ v, action: 'approve' });
                      }}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAsking({ v, action: 'reject' });
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                ) : v.status === 'approved' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAsking({ v, action: 'pull' });
                    }}
                  >
                    Pull
                  </Button>
                ) : undefined
              }
            />
          ))}
        </SettingsGroup>
      )}
      {asking ? (
        <Reason
          title={asking.action === 'reject' ? `Reject ${asking.v.name} ${asking.v.version}` : `Pull ${asking.v.name} ${asking.v.version}`}
          description={
            asking.action === 'reject'
              ? 'The publisher sees this, so say what to fix.'
              : 'New installs and upgrades to it stop. Workspaces that have it see this reason; nothing is removed from them.'
          }
          confirm={asking.action === 'reject' ? 'Reject' : 'Pull version'}
          busy={act.isPending}
          onClose={() => {
            setAsking(undefined);
          }}
          onConfirm={(reason) => {
            act.mutate({ v: asking.v, action: asking.action, reason });
          }}
        />
      ) : null}
    </div>
  );
}

function Reason(p: {
  title: string;
  description: string;
  confirm: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}): ReactElement {
  const [reason, setReason] = useState('');
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) p.onClose();
      }}
      title={p.title}
      description={p.description}
      actions={
        <>
          <Button variant="outline" onClick={p.onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={p.busy || reason.trim() === ''}
            onClick={() => {
              p.onConfirm(reason.trim());
            }}
          >
            {p.confirm}
          </Button>
        </>
      }
    >
      <FormField label="Reason">
        {(f) => (
          <Textarea
            {...f}
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
        )}
      </FormField>
    </SimpleDialog>
  );
}

function MyVersions(): ReactElement {
  const { api } = useSession();
  const versions = useQuery({ queryKey: ['my-versions'], queryFn: () => api.myVersions() });
  const rows = versions.data ?? [];
  if (versions.error) return <ErrorNote error={versions.error} />;
  if (versions.isLoading) return <Loading />;
  return rows.length === 0 ? (
    <EmptyState title="Nothing published yet">
      Pack, sign and publish with the ew-module command; each version shows here with its review.
    </EmptyState>
  ) : (
    <SettingsGroup title="Versions">
      {rows.map((v) => (
        <VersionRow key={`${v.key}@${v.version}`} v={v} />
      ))}
    </SettingsGroup>
  );
}

function PublisherKeys({ publisher }: { publisher: PublisherInfo }): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [key, setKey] = useState('');
  const [token, setToken] = useState<string>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['registry-me'] });
  const add = useMutation({
    mutationFn: () => api.addPublisherKey(publisher.id, key.trim()),
    onSuccess: async (r) => {
      setKey('');
      toast({ tone: 'settled', message: `Key ${r.keyId} added` });
      await refresh();
    },
  });
  const revoke = useMutation({ mutationFn: (keyId: string) => api.revokePublisherKey(publisher.id, keyId), onSuccess: refresh });
  const makeToken = useMutation({
    mutationFn: () => api.createPublishingToken(publisher.id, 'Publishing'),
    onSuccess: (r) => {
      setToken(r.token);
    },
  });
  return (
    <SettingsGroup title={publisher.name}>
      {publisher.keys.map((k) => (
        <div key={k.keyId} className="flex items-center gap-3 px-[18px] py-3">
          <KeyRound aria-hidden className="size-[18px] text-ink-muted" strokeWidth={1.8} />
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[13.5px] text-ink">{k.keyId}</p>
            <p className="text-[13px] text-ink-muted">Added {formatDate(k.addedAt.slice(0, 10))}</p>
          </div>
          {k.revoked ? (
            <StatusBadge tone="neutral">Revoked</StatusBadge>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Revoke key ${k.keyId}`}
              onClick={() => {
                revoke.mutate(k.keyId);
              }}
            >
              Revoke
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-col gap-3 px-[18px] py-3">
        <FormField label="Add a public key" hint="The publisher.pub file that ew-module keygen made. Never the private key.">
          {(f) => (
            <Textarea
              {...f}
              rows={3}
              className="font-mono text-[12.5px]"
              placeholder="-----BEGIN PUBLIC KEY-----"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="outline"
            disabled={makeToken.isPending}
            onClick={() => {
              makeToken.mutate();
            }}
          >
            New publishing token
          </Button>
          <Button
            disabled={add.isPending || key.trim() === ''}
            onClick={() => {
              add.mutate();
            }}
          >
            Add key
          </Button>
        </div>
        {(add.error ?? makeToken.error ?? revoke.error) ? <ErrorNote error={add.error ?? makeToken.error ?? revoke.error} /> : null}
      </div>
      {token !== undefined ? (
        <SimpleDialog
          open
          onOpenChange={(o) => {
            if (!o) setToken(undefined);
          }}
          title="Your publishing token"
          description="It is shown once. Set it as EW_PUBLISH_TOKEN where you run ew-module publish."
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(token).then(() => {
                    toast({ tone: 'neutral', message: 'Token copied' });
                  });
                }}
              >
                Copy
              </Button>
              <Button
                onClick={() => {
                  setToken(undefined);
                }}
              >
                Done
              </Button>
            </>
          }
        >
          <p className="font-mono text-[13px] break-all text-ink select-all">{token}</p>
        </SimpleDialog>
      ) : null}
    </SettingsGroup>
  );
}

function NewPublisher(): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [verified, setVerified] = useState(false);
  const create = useMutation({
    mutationFn: () => api.createPublisher(name.trim(), email.trim(), verified),
    onSuccess: async (p) => {
      toast({ tone: 'settled', message: `${p.name} can publish now` });
      setName('');
      setEmail('');
      setVerified(false);
      await qc.invalidateQueries({ queryKey: ['registry-me'] });
    },
  });
  return (
    <SettingsGroup title="Invite a publisher">
      <div className="flex flex-col gap-4 px-[18px] py-4">
        <FormField label="Publisher name" hint="Shown on its modules. It must match the publisher in their manifests.">
          {(f) => (
            <Input
              {...f}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="First member's email" hint="They need an account already.">
          {(f) => (
            <Input
              {...f}
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="flex items-center gap-2">
          <Checkbox
            id="verified-publisher"
            checked={verified}
            onCheckedChange={(v) => {
              setVerified(v === true);
            }}
          />
          <Label htmlFor="verified-publisher" className="font-normal">
            Verified: we checked who they are (their modules show Verified)
          </Label>
        </div>
        {create.error ? <ErrorNote error={create.error} /> : null}
        <div className="flex justify-end">
          <Button
            disabled={create.isPending || name.trim() === '' || email.trim() === ''}
            onClick={() => {
              create.mutate();
            }}
          >
            Invite publisher
          </Button>
        </div>
      </div>
    </SettingsGroup>
  );
}
