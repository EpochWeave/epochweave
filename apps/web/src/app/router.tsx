import type { ReactElement } from 'react';
import { Navigate, createBrowserRouter, useLocation, useParams, type RouteObject } from 'react-router';
import { ForgotPassword, ResetPassword, SignIn, SignUp, SsoReturn } from '../features/account/sign-in';
import { AcceptInvitation } from '../features/account/invite';
import { RecordPage } from '../features/records/record-page';
import { RecordList } from '../features/records/record-list';
import { MyWork } from '../features/records';
import { Approvals } from '../features/approvals/approvals';
import { Home, RequireSession, WorkspaceShell } from './shell';
import { PageLoading } from './page-loading';
import { StartPage } from '../features/start/start-page';
import { ScreenPage } from '../features/screens/screen-page';
import { NotFound, RouteError, SetupOnly } from '../shared/workspace/not-found';

/** A page only people who change setup open (ADR 0043); others see why it is not for them. */
const setupOnly = (Page: () => ReactElement) => (): ReactElement => (
  <SetupOnly>
    <Page />
  </SetupOnly>
);
const builder = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../features/builder/builder')).Builder),
});
const workflows = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/workflows/page')).Workflows,
});
const workflow = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../features/workflows/editor')).WorkflowEditor),
});
const compose = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../features/setup/build-with-ai')).BuildWithAi),
});
const report = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/reports/report-page')).ReportPage,
});
const profile = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/account/profile')).Profile,
});
const publishing = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/module-catalog/publishing')).Publishing,
});
const setup = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../features/setup/setup-page')).Setup });
const newInterface = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../features/interfaces/interface-page')).NewInterface),
});
const newForm = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../features/forms/form-page')).NewForm),
});
const publicPage = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/forms/public-page')).PublicPageView,
});
const reports = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/reports/report-list')).ReportsList,
});
const dashboard = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/reports/dashboard-page')).DashboardPage,
});
const oauthCallback = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/account/oauth-callback')).OAuthCallback,
});
const settings = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../features/settings/settings-page')).Settings,
});

/** Opening the app at a page whose code is still on the way: the frame, with the page's shape in it. */
function PageAhead(): ReactElement {
  const { workspaceId = '' } = useParams();
  return <PageLoading path={useLocation().pathname.slice(`/w/${workspaceId}`.length)} />;
}
const hydrateFallbackElement = <PageAhead />;

/** Links from before a page moved: the same address with its old part replaced. */
function Moved({ from, to }: { from: string; to: string }): ReactElement {
  const loc = useLocation();
  return <Navigate to={`${loc.pathname.replace(from, to)}${loc.search}`} replace />;
}

export const routes: RouteObject[] = [
  { path: '/sign-in', element: <SignIn /> },
  { path: '/sign-up', element: <SignUp /> },
  { path: '/sign-in/sso/:provider', element: <SsoReturn /> },
  { path: '/forgot-password', element: <ForgotPassword /> },
  { path: '/reset-password', element: <ResetPassword /> },
  { path: '/invite/:token', element: <AcceptInvitation /> },
  // For anybody with the address: no session is asked for (ADR 0056).
  { path: '/p/:address', lazy: publicPage, hydrateFallbackElement: <div /> },
  {
    element: <RequireSession />,
    children: [
      { path: '/', element: <Home /> },
      // Services send people back here after they sign a connection in.
      { path: '/oauth/callback', lazy: oauthCallback },
      {
        path: '/w/:workspaceId',
        element: <WorkspaceShell />,
        children: [
          {
            // Inside the shell, so a broken or unknown page keeps the sidebar and a way back.
            errorElement: <RouteError />,
            children: [
              { index: true, element: <StartPage opening={(path) => <PageLoading path={path} />} /> },
              { path: 'setup', lazy: setup, hydrateFallbackElement },
              { path: 'o/:object', element: <RecordList /> },
              { path: 'o/:object/:id', element: <RecordPage /> },
              { path: 's/new-form', lazy: newForm, hydrateFallbackElement },
              { path: 's/new/:interface', lazy: newInterface, hydrateFallbackElement },
              { path: 's/:screen', element: <ScreenPage /> },
              { path: 'r/:report', lazy: report, hydrateFallbackElement },
              { path: 'd/:dashboard', lazy: dashboard, hydrateFallbackElement },
              { path: 'reports', lazy: reports, hydrateFallbackElement },
              { path: 'mine', element: <MyWork /> },
              { path: 'approvals', element: <Approvals /> },
              { path: 'workflows', lazy: workflows, hydrateFallbackElement },
              { path: 'workflows/runs', lazy: workflows, hydrateFallbackElement },
              { path: 'workflows/:workflowId', lazy: workflow, hydrateFallbackElement },
              { path: 'inbox', element: <Moved from="/inbox" to="/approvals" /> },
              { path: 'runs', element: <Moved from="/runs" to="/workflows/runs" /> },
              { path: 'builder/~/workflows', element: <Moved from="/builder/~/workflows" to="/workflows" /> },
              { path: 'builder/workflow/:workflowId', element: <Moved from="/builder/workflow/" to="/workflows/" /> },
              // Settings and the builder load on first use: most visits never open them.
              { path: 'settings/:tab?', lazy: settings, hydrateFallbackElement },
              { path: 'profile', lazy: profile, hydrateFallbackElement },
              { path: 'publishing', lazy: publishing, hydrateFallbackElement },
              { path: 'builder', lazy: builder, hydrateFallbackElement },
              { path: 'compose', lazy: compose, hydrateFallbackElement },
              { path: 'builder/~/:tab', lazy: builder, hydrateFallbackElement },
              { path: 'builder/:object', lazy: builder, hydrateFallbackElement },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
    errorElement: <RouteError />,
  },
  { path: '*', element: <NotFound /> },
];

export const createRouter = (): ReturnType<typeof createBrowserRouter> => createBrowserRouter(routes);
