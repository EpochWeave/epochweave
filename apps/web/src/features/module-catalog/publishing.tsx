import {
  Button,
  EmptyState,
  FormField,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  formatDate,
  useToast,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { PublisherInfo, RegistryVersion } from '../../shared/api/client';
import { PermissionList } from './permissions';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote, PageTitle, TitleRow } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';
import { SettingsGroup } from '../../shared/ui/settings-rows';

const STATUS: Record<RegistryVersion['status'], { label: string; tone: 'neutral' | 'settled' | 'attention' | 'refused' }> = {
  waiting: { label: 'Waiting for review', tone: 'attention' },
  approved: { label: 'Approved', tone: 'settled' },
  rejected: { label: 'Rejected', tone: 'refused' },
  pulled: { label: 'Pulled', tone: 'refused' },
};

/**
 * Publishing (ADR 0030): a publisher's keys, tokens and versions. Account-level, opened from the menu;
 * nothing here belongs to the workspace. Review happens in the operator console (ADR 0031).
 */
export function Publishing(): ReactElement {
  const { id } = useWorkspace();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['registry-me'], queryFn: () => api.registryMe() });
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
        <TitleRow>
          <PageTitle>Publishing</PageTitle>
        </TitleRow>
      </header>
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-8 px-6 pt-6 pb-16 md:px-10">
        {me.error ? <ErrorNote error={me.error} /> : null}
        {me.isLoading ? (
          <VersionsLoading />
        ) : publishers.length === 0 ? (
          <EmptyState title="You don't publish modules yet">
            Publishing is by invitation for now. Ask us to make a publisher for your company; then you sign and upload modules with the
            ew-module command.
          </EmptyState>
        ) : (
          <Tabs defaultValue="modules" className="gap-6">
            <TabsList variant="line" className="w-full justify-start gap-4 border-b border-hairline">
              <TabsTrigger value="modules">Your modules</TabsTrigger>
              <TabsTrigger value="keys">Keys and tokens</TabsTrigger>
            </TabsList>
            <TabsContent value="modules">
              <MyVersions />
            </TabsContent>
            <TabsContent value="keys" className="flex flex-col gap-8">
              {publishers.map((p) => (
                <PublisherKeys key={p.id} publisher={p} />
              ))}
            </TabsContent>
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

function VersionsLoading(): ReactElement {
  return (
    <SettingsGroup title="Versions">
      <Loading label="Loading your modules" className="divide-y divide-hairline">
        <RowsSkeleton rows={3} end={2} className="px-[18px] py-3" />
      </Loading>
    </SettingsGroup>
  );
}

function MyVersions(): ReactElement {
  const { api } = useSession();
  const versions = useQuery({ queryKey: ['my-versions'], queryFn: () => api.myVersions() });
  const rows = versions.data ?? [];
  if (versions.error) return <ErrorNote error={versions.error} />;
  if (versions.isLoading) return <VersionsLoading />;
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
