import { Settings as SettingsIcon } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useNavigate, useParams } from 'react-router';
import { PageHeader } from '../../app/ui';
import { useWorkspace } from '../../app/workspace';
import { AiSettingsPage } from './ai';
import { Connections } from './connections';
import { GeneralSettings } from './general';
import { Agents, Members } from './people';
import { Roles } from './roles';

export function Settings(): ReactElement {
  const { id, can } = useWorkspace();
  const { tab = 'general' } = useParams();
  const navigate = useNavigate();
  const tabs = [
    { key: 'general', label: 'General', page: <GeneralSettings /> },
    { key: 'members', label: 'Members', page: <Members /> },
    { key: 'roles', label: 'Roles', page: <Roles /> },
    { key: 'agents', label: 'Agents', page: <Agents /> },
    ...(can('manageConnections')
      ? [
          { key: 'connections', label: 'Connections', page: <Connections /> },
          { key: 'ai', label: 'AI', page: <AiSettingsPage /> },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader icon={SettingsIcon} title="Settings" />
      <Tabs value={tab} onValueChange={(t) => void navigate(`/w/${id}/settings/${t}`)} className="px-6">
        <TabsList variant="line" aria-label="Settings">
          {tabs.map((t) => (
            <TabsTrigger key={t.key} value={t.key}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="max-w-4xl py-6">
            {t.page}
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}
