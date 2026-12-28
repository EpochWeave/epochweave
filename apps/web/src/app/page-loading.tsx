import type { ReactElement } from 'react';
import {
  CanvasPageLoading,
  ColumnPageLoading,
  ListPageLoading,
  RecordPageLoading,
  ReportListLoading,
  ReportPageLoading,
  ScreenPageLoading,
  SettingsPageLoading,
  SetupLoading,
  StudioLoading,
  TabbedPageLoading,
} from '../shared/ui/page-loading';

/** What the page at an address inside a workspace ("/o/crm.deal") looks like, before it is here. */
export function PageLoading({ path }: { path: string }): ReactElement {
  const [page = '', rest, more] = path.split(/[?#]/, 1)[0]?.split('/').filter(Boolean) ?? [];
  switch (page) {
    case 'o':
      return more !== undefined ? <RecordPageLoading /> : <ListPageLoading />;
    case 'r':
      return <ReportPageLoading />;
    case 'd':
      return <ReportPageLoading label="Opening the dashboard" />;
    case 's':
      return <ScreenPageLoading />;
    case 'setup':
      return <SetupLoading />;
    case 'reports':
      return <ReportListLoading />;
    case 'approvals':
      return (
        <TabbedPageLoading
          title="Approvals"
          description="What workflows are waiting on you for. Decide here or from the record."
          tabs={['Waiting on me', 'Forms', 'Asked by me', 'Decided']}
        />
      );
    case 'workflows':
      return rest !== undefined && rest !== 'runs' ? (
        <CanvasPageLoading />
      ) : (
        <TabbedPageLoading
          title="Workflows"
          description="Steps that run when something happens, and how each run went."
          tabs={['All workflows', 'Runs']}
        />
      );
    case 'builder':
      return (
        <TabbedPageLoading
          title="Builder"
          description="The objects, fields and status flows of this workspace. Each change is checked first and becomes a version you can roll back."
          tabs={['Objects', 'History']}
        />
      );
    case 'compose':
      return <StudioLoading />;
    case 'settings':
      return <SettingsPageLoading />;
    case 'profile':
      return <ColumnPageLoading crumb="Your profile" />;
    case 'publishing':
      return <ColumnPageLoading crumb="Modules / Publishing" title="Publishing" />;
    default:
      return <ListPageLoading />;
  }
}
