import { ActionGroup, Tabs, TabsContent, TabsList, TabsTrigger } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { PageHeader } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';
import { changesSetup } from '../../shared/workspace/access';
import { WorkflowList } from './workflow-list';
import { RunList } from './run-list';

/** Workflows and how their runs went. People who cannot change workflows see only their own runs. */
export function Workflows(): ReactElement {
  const { id, can } = useWorkspace();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const base = `/w/${id}/workflows`;
  if (!changesSetup(can))
    return (
      <>
        <PageHeader title="Workflow runs" description="Workflows you started, and how they went." />
        <div className="px-6 py-4">
          <RunList />
        </div>
      </>
    );
  return (
    <>
      <PageHeader
        title="Workflows"
        description="Steps that run when something happens, and how each run went."
        actions={
          <ActionGroup label="Actions" main={{ label: 'New workflow', icon: <Plus aria-hidden />, link: <NavLink to={`${base}/new`} /> }} />
        }
      />
      <Tabs
        value={pathname === `${base}/runs` ? 'runs' : 'all'}
        onValueChange={(tab) => void navigate(tab === 'runs' ? `${base}/runs` : base)}
        className="px-6"
      >
        <TabsList variant="line" aria-label="Workflows">
          <TabsTrigger value="all">All workflows</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="py-6">
          <WorkflowList />
        </TabsContent>
        <TabsContent value="runs" className="py-6">
          <RunList />
        </TabsContent>
      </Tabs>
    </>
  );
}
