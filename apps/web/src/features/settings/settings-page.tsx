import { ActionGroup, OptionSelect, cn, Loading, TextSkeleton } from '@ew/ui/components';
import {
  Archive,
  ClipboardList,
  ArrowLeftRight,
  Blocks,
  Bot,
  Building2,
  Cable,
  FlaskConical,
  Globe,
  KeyRound,
  LifeBuoy,
  History,
  House,
  PanelsTopLeft,
  Shapes,
  Palette,
  Plug,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactElement } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { AiSettingsPage } from './ai';
import { Currencies } from './currencies';
import { BrandingSettings, GeneralSettings, RegionalSettings } from './general';
import { Agents } from './agents';
import { Members } from './people';
import { Roles } from './roles';
import { SampleDataSettings } from './sample-data';
import { Sandboxes } from './sandboxes';
import { StartSettings } from './start';
import { SupportAccess } from './support-access';
import { DataSettings } from './data';
import { PageTitle, TitleRow } from '../../shared/ui/page';
import { SettingsLoading } from '../../shared/ui/page-loading';
import { changesSetup } from '../../shared/workspace/access';
import { MetadataHistory, Objects } from '../builder';
import { InterfaceGallery } from '../interfaces';
import { Connections, Connectors } from '../connectors';
import { ModuleDetail, Modules, useListing } from '../module-catalog';

interface Page {
  readonly key: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly page: ReactElement;
}

const BUILDER = 'Builder';

/**
 * Settings of the workspace, grouped the way people look for them: the workspace itself and its modules,
 * what it is built of, its people and its connections. A person's own preferences live in their profile.
 */
export function Settings(): ReactElement {
  const { id, can } = useWorkspace();
  const { tab = 'general' } = useParams();
  const navigate = useNavigate();
  // Sandboxes are made from a real workspace, by people who change its metadata.
  const current = useRead<{ sandbox: unknown }>('sandboxes.current');
  const sandboxes = can('manageMetadata') && current.data?.sandbox === null;
  // Workspaces write their own connectors only where EpochWeave turned that on (ADR 0039).
  const custom = useRead<{ allowed: boolean }>('connectors.custom');
  // Each page shows only to people whose role can change what it holds (ADR 0043).
  const setup = changesSetup(can);
  const groups: { title: string; pages: Page[] }[] = [
    {
      title: 'Workspace',
      pages: [
        ...(setup
          ? [
              { key: 'general', label: 'General', icon: Building2, page: <GeneralSettings /> },
              { key: 'regional', label: 'Regional and currency', icon: Globe, page: <RegionalSettings /> },
              { key: 'currencies', label: 'Exchange rates', icon: ArrowLeftRight, page: <Currencies /> },
              { key: 'branding', label: 'Branding', icon: Palette, page: <BrandingSettings /> },
              { key: 'start', label: 'Start page', icon: House, page: <StartSettings /> },
              { key: 'modules', label: 'Modules', icon: Blocks, page: <Modules /> },
              { key: 'sample-data', label: 'Sample data', icon: ClipboardList, page: <SampleDataSettings /> },
            ]
          : []),
        ...(sandboxes ? [{ key: 'sandboxes', label: 'Sandboxes', icon: FlaskConical, page: <Sandboxes /> }] : []),
        ...(can('manageMembers') ? [{ key: 'data', label: 'Data and deletion', icon: Archive, page: <DataSettings /> }] : []),
      ],
    },
    ...(setup
      ? [
          {
            title: BUILDER,
            pages: [
              { key: 'objects', label: 'Objects', icon: Shapes, page: <Objects /> },
              { key: 'interfaces', label: 'Interfaces', icon: PanelsTopLeft, page: <InterfaceGallery /> },
              { key: 'history', label: 'Version history', icon: History, page: <MetadataHistory /> },
            ],
          },
        ]
      : []),
    {
      title: 'People',
      pages: [
        ...(can('manageMembers') ? [{ key: 'members', label: 'Members', icon: Users, page: <Members /> }] : []),
        ...(can('manageRoles') ? [{ key: 'roles', label: 'Roles', icon: ShieldCheck, page: <Roles /> }] : []),
        ...(can('manageMembers') ? [{ key: 'agents', label: 'Agents', icon: KeyRound, page: <Agents /> }] : []),
        // Owners decide who from EpochWeave may look inside (ADR 0031); the page says so to others.
        ...(can('manageMembers') ? [{ key: 'support', label: 'Support access', icon: LifeBuoy, page: <SupportAccess /> }] : []),
      ],
    },
    ...(can('manageConnections')
      ? [
          {
            title: 'Connections',
            pages: [
              { key: 'connections', label: 'Services', icon: Plug, page: <Connections /> },
              ...(custom.data?.allowed === true ? [{ key: 'connectors', label: 'Connectors', icon: Cable, page: <Connectors /> }] : []),
              { key: 'ai', label: 'AI', icon: Bot, page: <AiSettingsPage /> },
            ],
          },
        ]
      : []),
  ];
  const shown = groups.filter((g) => g.pages.length > 0);
  const all = shown.flatMap((g) => g.pages);
  // A module's own page opens from Modules, which stays the one place modules are found.
  const ns = tab.startsWith('module-') ? tab.slice('module-'.length) : undefined;
  const listing = useListing(ns ?? '');
  const page = all.find((p) => p.key === (ns !== undefined ? 'modules' : tab)) ?? all[0];
  const building = shown.find((g) => g.title === BUILDER)?.pages.some((p) => p === page) === true;
  const crumbs = [
    { label: 'Settings', to: `/w/${id}/settings` },
    ...(ns !== undefined ? [{ label: 'Modules', to: `/w/${id}/settings/modules` }] : []),
  ];
  // Whether these two pages are here at all is asked first; meanwhile another page must not show in their place.
  const asking = (tab === 'sandboxes' && current.isLoading) || (tab === 'connectors' && custom.isLoading);
  const known = ns !== undefined ? (listing.module?.name ?? 'Module') : (page?.label ?? 'Settings');
  const title = asking || (ns !== undefined && listing.loading) ? <TextSkeleton className="w-32" /> : known;
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex flex-col gap-1.5 border-b border-hairline px-6 pt-2.5 pb-3">
        <nav aria-label="Breadcrumb" className="flex min-h-[26px] items-center gap-1.5 text-xs text-ink-muted">
          {crumbs.map((c) => (
            <span key={c.to} className="flex items-center gap-1.5">
              <Link to={c.to} className="hover:text-ink hover:underline">
                {c.label}
              </Link>
              <span aria-hidden>/</span>
            </span>
          ))}
          <div className="min-w-0 truncate text-ink">{title}</div>
        </nav>
        <TitleRow
          actions={
            building ? (
              <ActionGroup label="Actions" main={{ label: 'Build with AI', link: <NavLink to={`/w/${id}/compose`} /> }} />
            ) : undefined
          }
        >
          <PageTitle>{title}</PageTitle>
        </TitleRow>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* On a phone the menu is one picker, so the page itself comes first. */}
        <div className="border-b border-hairline px-6 py-3 md:hidden">
          <OptionSelect
            aria-label="Settings page"
            value={page?.key ?? 'general'}
            onValueChange={(k) => void navigate(`/w/${id}/settings/${k}`)}
            options={shown.flatMap((g) => g.pages.map((p) => ({ value: p.key, label: `${g.title} · ${p.label}` })))}
          />
        </div>
        <nav aria-label="Settings" className="hidden shrink-0 border-hairline px-3.5 py-4 md:block md:w-60 md:border-r">
          {shown.map((g) => (
            <div key={g.title} className="mt-4 first:mt-0">
              <h2 className="mx-2.5 mb-1 text-[12.5px] font-medium text-ink-muted">{g.title}</h2>
              <ul className="flex flex-col gap-px">
                {g.pages.map((p) => (
                  <li key={p.key}>
                    <NavLink
                      to={`/w/${id}/settings/${p.key}`}
                      aria-current={p.key === page?.key ? 'page' : undefined}
                      className={cn(
                        'flex h-8 items-center rounded-control px-2.5 text-ink-muted hover:bg-ink/[0.04] hover:text-ink',
                        p.key === page?.key && 'bg-ink/[0.06] font-medium text-ink',
                      )}
                    >
                      <p.icon aria-hidden className="mr-2.5 size-4 shrink-0" strokeWidth={1.8} />
                      {p.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="min-w-0 flex-1 px-6 pt-6 pb-16 md:px-10">
          {ns !== undefined && setup ? (
            <ModuleDetail ns={ns} />
          ) : asking ? (
            <Loading>
              <SettingsLoading groups={1} />
            </Loading>
          ) : page ? (
            page.page
          ) : (
            <p className="max-w-prose text-ink-muted">
              Your role has no workspace settings to change. Your own preferences are in your profile.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
