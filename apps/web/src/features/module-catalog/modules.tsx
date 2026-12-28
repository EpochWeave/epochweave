import {
  Button,
  EmptyState,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Loading,
  BoxSkeleton,
  RowsSkeleton,
  TextSkeleton,
  times,
} from '@ew/ui/components';
import { Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { ModulePermissionsInfo } from '../../shared/api/client';
import { Link } from 'react-router';
import { useApply } from '../../shared/metadata/apply';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { ModuleBanner, ModuleTile } from '../../shared/ui/module-art';
import { ModuleSettingsBody, useModuleSettings } from './module-settings';
import { PermissionList } from './permissions';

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
  /** Official (ours), Verified (a publisher we checked) or Community (reviewed, by anyone else). */
  readonly label: 'official' | 'verified' | 'community';
  readonly categories?: readonly string[];
  /** What a marketplace module may do (ADR 0030); ours ship with the platform. */
  readonly permissions?: ModulePermissionsInfo;
  /** Versions withdrawn from the marketplace, with why. */
  readonly withdrawn: Readonly<Record<string, string>>;
  /** The newest version on offer; none when every version was withdrawn. */
  readonly latest: string | null;
  readonly versions: readonly string[];
  readonly requires: Readonly<Record<string, string>>;
}

const LABEL: Record<Listing['label'], string> = { official: 'Official', verified: 'Verified', community: 'Community' };
const CATEGORY: Record<string, string> = {
  finance: 'Finance',
  sales: 'Sales',
  operations: 'Operations',
  people: 'People',
  property: 'Property',
  industry: 'Industry',
  reporting: 'Reporting',
  integrations: 'Integrations',
  tools: 'Tools',
};
const namespaceOf = (key: string): string => key.replace(/-/g, '');

/** The module catalog: a tile and a name for each; everything else is on the module's own page. */
export function Modules(): ReactElement {
  const { id, meta } = useWorkspace();
  const list = useRead<{ modules: Listing[] }>('modules.available');
  const installed = new Map(meta.resolved.modules.map((m) => [m.key, m.version]));
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const all = list.data?.modules ?? [];
  const categories = [...new Set(all.flatMap((m) => m.categories ?? []))].sort((a, b) =>
    (CATEGORY[a] ?? a).localeCompare(CATEGORY[b] ?? b),
  );
  const q = query.trim().toLowerCase();
  const modules = all.filter(
    (m) =>
      (category === undefined || (m.categories ?? []).includes(category)) &&
      (q === '' || [m.name, m.summary ?? '', m.publisher, m.description].some((t) => t.toLowerCase().includes(q))),
  );
  const groups = [
    { title: 'Installed', items: modules.filter((m) => installed.has(m.key)) },
    { title: 'Available', items: modules.filter((m) => !installed.has(m.key)) },
  ].filter((g) => g.items.length > 0);
  if (list.error) return <ErrorNote error={list.error} />;
  if (list.isLoading)
    return (
      <Loading label="Loading modules" className="flex max-w-[960px] flex-col gap-8">
        <BoxSkeleton className="h-8 w-full max-w-sm rounded-lg opacity-60" />
        <div className="flex flex-col gap-3">
          <div className="text-[15px]">
            <TextSkeleton className="w-20" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <RowsSkeleton rows={9} lead="tile" className="rounded-xl border border-hairline bg-surface p-3" />
          </div>
        </div>
      </Loading>
    );
  if (all.length === 0) return <EmptyState title="No modules on offer">Modules appear here when the registry publishes them.</EmptyState>;
  return (
    <div className="flex max-w-[960px] flex-col gap-8">
      <div className="flex flex-col gap-3">
        <InputGroup className="max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Find a module"
            placeholder="Find a module"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
        </InputGroup>
        {categories.length > 0 ? (
          <div role="group" aria-label="Categories" className="flex flex-wrap gap-2">
            {[undefined, ...categories].map((c) => (
              <Button
                key={c ?? 'all'}
                size="sm"
                variant={category === c ? 'default' : 'outline'}
                aria-pressed={category === c}
                onClick={() => {
                  setCategory(c);
                }}
              >
                {c === undefined ? 'All' : (CATEGORY[c] ?? c)}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {groups.length === 0 ? <EmptyState title="No module matches">Try other words, or another category.</EmptyState> : null}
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
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{m.name}</span>
                    <span className="block truncate text-[13px] text-ink-muted">
                      {installed.has(m.key) ? `Version ${installed.get(m.key) ?? ''}` : (m.summary ?? m.publisher)}
                    </span>
                  </span>
                  {m.label !== 'official' ? (
                    <StatusBadge tone={m.label === 'verified' ? 'settled' : 'neutral'}>{LABEL[m.label]}</StatusBadge>
                  ) : null}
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
export function useListing(ns: string): { readonly module: Listing | undefined; readonly loading: boolean } {
  const list = useRead<{ modules: Listing[] }>('modules.available');
  return { module: list.data?.modules.find((m) => namespaceOf(m.key) === ns), loading: list.isLoading };
}

/** A module's page on its way: its banner and tile, its name and what it does. */
function ModuleLoading(): ReactElement {
  return (
    <Loading label="Opening the module" className="flex max-w-[960px] flex-col gap-6">
      <div className="flex flex-col">
        <BoxSkeleton className="h-36 w-full rounded-xl" />
        <div className="flex items-end gap-4 px-5">
          <span className="-mt-8 rounded-[18px] bg-surface p-1">
            <BoxSkeleton className="size-16 rounded-[14px]" />
          </span>
          <div className="min-w-0 flex-1 pt-3">
            <TextSkeleton className="w-40 opacity-60" />
            <TextSkeleton className="w-72" />
          </div>
          <BoxSkeleton className="h-8 w-20 rounded-lg opacity-60" />
        </div>
      </div>
      <div className="flex max-w-[68ch] flex-col">
        {times(4).map((n) => (
          <TextSkeleton key={n} className={n === 3 ? 'w-1/2' : 'w-full'} />
        ))}
      </div>
    </Loading>
  );
}

/**
 * One module: its banner and tile, what it does, what it needs, its settings when installed, and
 * installing, upgrading or removing it (each a checked change to the workspace).
 */
export function ModuleDetail({ ns }: { ns: string }): ReactElement {
  const { meta, can } = useWorkspace();
  const { module: m, loading } = useListing(ns);
  const apply = useApply();
  const [removing, setRemoving] = useState(false);
  const own = useModuleSettings();
  const settings = own.modules.find((x) => x.module === ns);
  const installed = meta.resolved.modules.find((x) => namespaceOf(x.key) === ns);
  // An installed module opens on its settings, so whether it has any is known first.
  if (loading || (installed !== undefined && own.loading)) return <ModuleLoading />;
  if (!m) return <EmptyState title="No such module">It may have been withdrawn from the marketplace.</EmptyState>;
  const current = installed?.version;
  const editable = can('manageMetadata');
  const needs = Object.keys(m.requires);
  const upgradable =
    current !== undefined && m.latest !== null && current !== m.latest && m.versions.indexOf(current) > m.versions.indexOf(m.latest);
  const withdrawn = current !== undefined ? m.withdrawn[current] : undefined;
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
              <StatusBadge tone={m.label === 'verified' ? 'settled' : 'neutral'}>{LABEL[m.label]}</StatusBadge>
              {current !== undefined ? (
                <StatusBadge tone={withdrawn !== undefined ? 'refused' : 'settled'}>Installed {current}</StatusBadge>
              ) : null}
              <span>
                {m.publisher}
                {m.latest !== null ? `, version ${m.latest}` : ''}
              </span>
            </p>
            {m.summary !== undefined ? <p className="mt-1 text-ink">{m.summary}</p> : null}
          </div>
          {editable ? (
            <div className="flex gap-2">
              {current === undefined ? (
                m.latest !== null ? (
                  <Button
                    disabled={apply.busy}
                    onClick={() => {
                      if (m.latest !== null) apply.run(`Install ${m.name}`, [{ op: 'installModule', module: m.key, version: m.latest }]);
                    }}
                  >
                    Install
                  </Button>
                ) : null
              ) : (
                <>
                  {upgradable ? (
                    <Button
                      disabled={apply.busy}
                      onClick={() => {
                        if (m.latest !== null)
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
      {withdrawn !== undefined ? (
        <div role="alert" className="rounded-lg border border-refused/30 bg-refused-soft px-4 py-3 text-[13.5px] text-ink">
          Version {current} was withdrawn from the marketplace: {withdrawn}.{' '}
          {m.latest !== null ? `Upgrade to ${m.latest}, or remove it.` : 'Remove it, or keep it as it is; nothing changes unless you do.'}
        </div>
      ) : null}
      {m.latest === null && current === undefined ? (
        <p className="text-[13.5px] text-ink-muted">Every version was withdrawn; it cannot be installed now.</p>
      ) : null}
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
            <dd>{m.latest ?? 'None on offer'}</dd>
            {m.categories !== undefined && m.categories.length > 0 ? (
              <>
                <dt className="text-ink-muted">Category</dt>
                <dd>{m.categories.map((c) => CATEGORY[c] ?? c).join(', ')}</dd>
              </>
            ) : null}
            {needs.length > 0 ? (
              <>
                <dt className="text-ink-muted">Needs</dt>
                <dd>{needs.join(', ')}</dd>
              </>
            ) : null}
          </dl>
          {m.permissions !== undefined ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[14px] font-semibold text-ink">What it may do</h3>
              <PermissionList permissions={m.permissions} />
              <p className="text-[13px] text-ink-muted">
                {LABEL[m.label]} module, reviewed by EpochWeave and signed. Its code, if any, runs sandboxed with only these permissions.
              </p>
            </div>
          ) : null}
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
