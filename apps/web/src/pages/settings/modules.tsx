import { Button, EmptyState, SimpleDialog, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useApply } from '../../app/apply';
import { ErrorNote, Loading } from '../../app/ui';
import { useRead, useWorkspace } from '../../app/workspace';
import { ModuleBanner, ModuleTile } from './module-art';
import { ModuleSettingsBody, useModuleSettings } from './module-settings';

export interface Listing {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly summary?: string;
  readonly icon?: string;
  readonly accent?: string;
  readonly logo?: string;
  readonly banner?: string;
  readonly tier: 'system' | 'official' | 'partner';
  readonly publisher: string;
  readonly latest: string;
  readonly versions: readonly string[];
  readonly requires: Readonly<Record<string, string>>;
}

const TIER: Record<Listing['tier'], string> = { system: 'System', official: 'Official', partner: 'Partner' };
const namespaceOf = (key: string): string => key.replace(/-/g, '');

/** The module catalog: a tile and a name for each; everything else is on the module's own page. */
export function Modules(): ReactElement {
  const { id, meta } = useWorkspace();
  const list = useRead<{ modules: Listing[] }>('modules.available');
  const installed = new Map(meta.resolved.modules.map((m) => [m.key, m.version]));
  const modules = list.data?.modules ?? [];
  const groups = [
    { title: 'Installed', items: modules.filter((m) => installed.has(m.key)) },
    { title: 'Available', items: modules.filter((m) => !installed.has(m.key)) },
  ].filter((g) => g.items.length > 0);
  if (list.error) return <ErrorNote error={list.error} />;
  if (list.isLoading) return <Loading />;
  if (modules.length === 0)
    return <EmptyState title="No modules on offer">Modules appear here when the registry publishes them.</EmptyState>;
  return (
    <div className="flex max-w-[960px] flex-col gap-8">
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="flex flex-col gap-3">
          <h2 className="text-[15px] font-semibold text-ink">{g.title}</h2>
          <ul aria-label={`${g.title} modules`} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((m) => (
              <li key={m.key}>
                <Link
                  to={`/w/${id}/settings/module-${namespaceOf(m.key)}`}
                  aria-label={m.name}
                  className="flex items-center gap-3 rounded-xl border border-hairline bg-surface p-3 transition-colors hover:border-ink/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <ModuleTile m={m} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{m.name}</span>
                    <span className="block truncate text-[13px] text-ink-muted">
                      {installed.has(m.key) ? `Version ${installed.get(m.key) ?? ''}` : (m.summary ?? m.publisher)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Find a catalog listing by the namespace used in its settings address. */
export function useListing(ns: string): Listing | undefined {
  const list = useRead<{ modules: Listing[] }>('modules.available');
  return list.data?.modules.find((m) => namespaceOf(m.key) === ns);
}

/**
 * One module: its banner and tile, what it does, what it needs, its settings when installed, and
 * installing, upgrading or removing it (each a checked change to the workspace).
 */
export function ModuleDetail({ ns }: { ns: string }): ReactElement {
  const { meta, can } = useWorkspace();
  const m = useListing(ns);
  const apply = useApply();
  const [removing, setRemoving] = useState(false);
  const settings = useModuleSettings().modules.find((x) => x.module === ns);
  if (!m) return <Loading />;
  const current = meta.resolved.modules.find((x) => x.key === m.key)?.version;
  const editable = can('manageMetadata');
  const needs = Object.keys(m.requires);
  const upgradable = current !== undefined && current !== m.latest && m.versions.indexOf(current) > 0;
  return (
    <div className="flex max-w-[960px] flex-col gap-6">
      <div className="flex flex-col">
        <ModuleBanner m={m} />
        <div className="flex flex-wrap items-end gap-4 px-5">
          <span className="-mt-8 rounded-[18px] bg-surface p-1">
            <ModuleTile m={m} size="lg" />
          </span>
          <div className="min-w-0 flex-1 pt-3">
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
              <StatusBadge>{TIER[m.tier]}</StatusBadge>
              {current !== undefined ? <StatusBadge tone="settled">Installed {current}</StatusBadge> : null}
              <span>
                {m.publisher} · version {m.latest}
              </span>
            </p>
            {m.summary !== undefined ? <p className="mt-1 text-ink">{m.summary}</p> : null}
          </div>
          {editable ? (
            <div className="flex gap-2">
              {current === undefined ? (
                <Button
                  disabled={apply.busy}
                  onClick={() => {
                    apply.run(`Install ${m.name}`, [{ op: 'installModule', module: m.key, version: m.latest }]);
                  }}
                >
                  Install
                </Button>
              ) : (
                <>
                  {upgradable ? (
                    <Button
                      disabled={apply.busy}
                      onClick={() => {
                        apply.run(`Upgrade ${m.name} to ${m.latest}`, [{ op: 'upgradeModule', module: m.key, version: m.latest }]);
                      }}
                    >
                      Upgrade to {m.latest}
                    </Button>
                  ) : null}
                  <Button
                    variant="outline"
                    disabled={apply.busy}
                    onClick={() => {
                      setRemoving(true);
                    }}
                  >
                    Remove
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
      {apply.error ? <ErrorNote error={apply.error} /> : null}
      <Tabs defaultValue={current !== undefined && settings ? 'settings' : 'about'} className="gap-5">
        <TabsList variant="line" className="w-full justify-start gap-4 border-b border-hairline">
          <TabsTrigger value="about" className="flex-none px-1">
            About
          </TabsTrigger>
          {current !== undefined && settings ? (
            <TabsTrigger value="settings" className="flex-none px-1">
              Settings
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="about" className="flex max-w-[68ch] flex-col gap-4">
          <p className="leading-relaxed text-ink">{m.description}</p>
          <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm">
            <dt className="text-ink-muted">Publisher</dt>
            <dd>{m.publisher}</dd>
            <dt className="text-ink-muted">Latest version</dt>
            <dd>{m.latest}</dd>
            {needs.length > 0 ? (
              <>
                <dt className="text-ink-muted">Needs</dt>
                <dd>{needs.join(', ')}</dd>
              </>
            ) : null}
          </dl>
          <p className="text-[13px] text-ink-muted">Your changes to it stay yours when it upgrades.</p>
        </TabsContent>
        {current !== undefined && settings ? (
          <TabsContent value="settings">
            <ModuleSettingsBody m={settings} />
          </TabsContent>
        ) : null}
      </Tabs>
      <SimpleDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${m.name}?`}
        description="Its objects, rules, workflows and pages leave the workspace, with your changes to them."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                apply.run(`Remove ${m.name}`, [{ op: 'uninstallModule', module: m.key }]);
                setRemoving(false);
              }}
            >
              Remove module
            </Button>
          </>
        }
      >
        <p className="text-ink-muted">If records are stored in it, you are asked again before any data is deleted.</p>
      </SimpleDialog>
      {apply.confirm}
    </div>
  );
}
