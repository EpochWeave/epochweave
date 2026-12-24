import { Tabs, TabsContent, TabsList, TabsTrigger } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useNavigate, useParams } from 'react-router';
import { PageHeader } from '../../app/ui';
import { useWorkspace } from '../../app/workspace';
import { AiSettingsPage } from './ai';
import { Connections } from './connections';
import { Currencies } from './currencies';
import { GeneralSettings } from './general';
import { ModuleSettingsList } from './module-settings';
import { Modules } from './modules';
import { Agents, Members } from './people';
import { Preferences } from './preferences';
import { Roles } from './roles';

export function Settings(): ReactElement {
  const { id, can } = useWorkspace();
  const { tab = 'general' } = useParams();
  const navigate = useNavigate();
  const tabs = [
    { key: 'general', label: 'Workspace', page: <GeneralSettings /> },
    { key: 'preferences', label: 'My preferences', page: <Preferences /> },
    { key: 'currencies', label: 'Currencies', page: <Currencies /> },
    { key: 'members', label: 'Members', page: <Members /> },
    { key: 'roles', label: 'Roles', page: <Roles /> },
    { key: 'agents', label: 'Agents', page: <Agents /> },
    {
      key: 'modules',
      label: 'Modules',
      page: (
        <div className="flex flex-col gap-10">
          <Modules />
          <ModuleSettingsList />
        </div>
      ),
    },
    ...(can('manageConnections')
      ? [
          { key: 'connections', label: 'Connections', page: <Connections /> },
          { key: 'ai', label: 'AI', page: <AiSettingsPage /> },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title="Settings"
        description="The business, your preferences, currencies, people, modules and how the workspace connects to other services."
      />
      <Tabs
        value={tab}
        orientation="vertical"
        onValueChange={(t) => void navigate(`/w/${id}/settings/${t}`)}
        className="flex flex-1 flex-col gap-6 px-6 py-6 md:flex-row md:gap-10 md:px-8"
      >
        <TabsList aria-label="Settings" className="h-fit w-full shrink-0 items-stretch gap-0.5 bg-transparent p-0 md:w-48">
          {tabs.map((t) => (
            <TabsTrigger
              key={t.key}
              value={t.key}
              className="h-8 justify-start rounded-control px-2.5 font-normal text-ink-muted hover:bg-ink/[0.04] data-active:bg-ink/[0.06] data-active:font-medium data-active:text-ink data-active:shadow-none"
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="min-w-0 max-w-3xl flex-1">
            {t.page}
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}
