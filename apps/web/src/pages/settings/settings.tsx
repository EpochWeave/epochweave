import { cn } from '@ew/ui/components';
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
  readonly page: ReactElement;
}

/**
 * Settings of the workspace, grouped the way people look for them: the workspace itself, its
 * modules, its people and its connections. A person's own preferences live in their profile.
 */
export function Settings(): ReactElement {
  const { id, can, settings } = useWorkspace();
  const { tab = 'general' } = useParams();
  const { modules } = useModuleSettings();
  const groups: { title: string; pages: Page[] }[] = [
    {
      title: 'Workspace',
      pages: [
        { key: 'general', label: 'General', page: <GeneralSettings /> },
        { key: 'regional', label: 'Regional and currency', page: <RegionalSettings /> },
        { key: 'branding', label: 'Branding', page: <BrandingSettings /> },
        ...(settings.locale.currencies.length > 0 ? [{ key: 'currencies', label: 'Exchange rates', page: <Currencies /> }] : []),
      ],
    },
    {
      title: 'Modules',
      pages: [
        { key: 'modules', label: 'Installed modules', page: <Modules /> },
        ...modules.map((m) => ({ key: `module-${m.module}`, label: m.label, page: <ModuleSettingsPage module={m.module} /> })),
      ],
    },
    {
      title: 'People',
      pages: [
        { key: 'members', label: 'Members', page: <Members /> },
        { key: 'roles', label: 'Roles', page: <Roles /> },
        { key: 'agents', label: 'Agents', page: <Agents /> },
      ],
    },
    ...(can('manageConnections')
      ? [
          {
            title: 'Connections',
            pages: [
              { key: 'connections', label: 'Services', page: <Connections /> },
              { key: 'ai', label: 'AI', page: <AiSettingsPage /> },
            ],
          },
        ]
      : []),
  ];
  const all = groups.flatMap((g) => g.pages);
  // Exchange rates stay reachable by address while no other currency is in use.
  const current =
    all.find((p) => p.key === tab) ?? (tab === 'currencies' ? { key: tab, label: 'Exchange rates', page: <Currencies /> } : all[0]);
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
