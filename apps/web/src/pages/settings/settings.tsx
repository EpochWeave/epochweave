import { cn } from '@ew/ui/components';
import { ArrowLeftRight, Blocks, Bot, Building2, Globe, KeyRound, Palette, Plug, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { NavLink, useParams } from 'react-router';
import { useWorkspace } from '../../app/workspace';
import { AiSettingsPage } from './ai';
import { Connections } from './connections';
import { Currencies } from './currencies';
import { BrandingSettings, GeneralSettings, RegionalSettings } from './general';
import { ModuleSettingsPage, useModuleSettings } from './module-settings';
import { Modules } from './modules';
import { Agents, Members } from './people';
import { Roles } from './roles';

interface Page {
  readonly key: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly page: ReactElement;
}

/**
 * Settings of the workspace, grouped the way people look for them: the workspace itself, its
 * modules, its people and its connections. A person's own preferences live in their profile.
 */
export function Settings(): ReactElement {
  const { id, can } = useWorkspace();
  const { tab = 'general' } = useParams();
  const { modules } = useModuleSettings();
  const groups: { title: string; pages: Page[] }[] = [
    {
      title: 'Workspace',
      pages: [
        { key: 'general', label: 'General', icon: Building2, page: <GeneralSettings /> },
        { key: 'regional', label: 'Regional and currency', icon: Globe, page: <RegionalSettings /> },
        { key: 'currencies', label: 'Exchange rates', icon: ArrowLeftRight, page: <Currencies /> },
        { key: 'branding', label: 'Branding', icon: Palette, page: <BrandingSettings /> },
        { key: 'modules', label: 'Modules', icon: Blocks, page: <Modules /> },
      ],
    },
    {
      title: 'People',
      pages: [
        { key: 'members', label: 'Members', icon: Users, page: <Members /> },
        { key: 'roles', label: 'Roles', icon: ShieldCheck, page: <Roles /> },
        { key: 'agents', label: 'Agents', icon: KeyRound, page: <Agents /> },
      ],
    },
    ...(can('manageConnections')
      ? [
          {
            title: 'Connections',
            pages: [
              { key: 'connections', label: 'Services', icon: Plug, page: <Connections /> },
              { key: 'ai', label: 'AI', icon: Bot, page: <AiSettingsPage /> },
            ],
          },
        ]
      : []),
  ];
  const all = groups.flatMap((g) => g.pages);
  // A module's own settings open from Modules, which stays the one place modules are found.
  const module = tab.startsWith('module-') ? modules.find((m) => `module-${m.module}` === tab) : undefined;
  const current = module
    ? { key: 'modules', label: module.label, icon: Blocks, page: <ModuleSettingsPage module={module.module} /> }
    : (all.find((p) => p.key === tab) ?? all[0]);
  return (
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <nav aria-label="Settings" className="shrink-0 border-hairline px-3.5 py-5 md:w-60 md:border-r">
        <h1 className="mx-2.5 mb-3 text-[19px] font-semibold text-ink">Settings</h1>
        {groups.map((g) => (
          <div key={g.title} className="mt-4 first:mt-0">
            <h2 className="mx-2.5 mb-1 text-[12.5px] font-medium text-ink-muted">{g.title}</h2>
            <ul className="flex flex-col gap-px">
              {g.pages.map((p) => (
                <li key={p.key}>
                  <NavLink
                    to={`/w/${id}/settings/${p.key}`}
                    aria-current={p.key === current?.key ? 'page' : undefined}
                    className={cn(
                      'flex h-8 items-center rounded-control px-2.5 text-ink-muted hover:bg-ink/[0.04] hover:text-ink',
                      p.key === current?.key && 'bg-ink/[0.06] font-medium text-ink',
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
      <div className="min-w-0 flex-1 px-6 pt-7 pb-16 md:px-12">{current?.page}</div>
    </div>
  );
}
