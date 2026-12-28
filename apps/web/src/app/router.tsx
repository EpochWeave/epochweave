import type { ReactElement } from 'react';
import { Navigate, createBrowserRouter, useLocation, type RouteObject } from 'react-router';
import { ForgotPassword, ResetPassword, SignIn, SignUp, SsoReturn } from '../pages/auth';
import { AcceptInvitation } from '../pages/invite';
import { RecordPage } from '../pages/record';
import { RecordList } from '../pages/records';
import { Approvals } from '../pages/approvals';
import { Home, RequireSession, WorkspaceShell } from '../pages/shell';
import { StartPage } from '../pages/start';
import { ScreenPage } from '../pages/screen';
import { NotFound, RouteError, SetupOnly } from '../pages/not-found';

/** A page only people who change setup open (ADR 0043); others see why it is not for them. */
const setupOnly = (Page: () => ReactElement) => (): ReactElement => (
  <SetupOnly>
    <Page />
  </SetupOnly>
);
const builder = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../pages/builder')).Builder),
});
const workflows = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/workflows/page')).Workflows,
});
const workflow = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../pages/workflows/editor')).WorkflowEditor),
});
const compose = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: setupOnly((await import('../pages/setup/assistant')).BuildWithAi),
});
const report = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/report')).ReportPage });
const profile = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/profile')).Profile });
const publishing = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/publishing')).Publishing,
});
const setup = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/setup/setup')).Setup });
const reports = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/reports-list')).ReportsList,
});
const dashboard = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/dashboard')).DashboardPage,
});
const oauthCallback = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/oauth-callback')).OAuthCallback,
});
const settings = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/settings/settings')).Settings,
});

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
              { index: true, element: <StartPage /> },
              { path: 'setup', lazy: setup },
              { path: 'o/:object', element: <RecordList /> },
              { path: 'o/:object/:id', element: <RecordPage /> },
              { path: 's/:screen', element: <ScreenPage /> },
              { path: 'r/:report', lazy: report },
              { path: 'd/:dashboard', lazy: dashboard },
              { path: 'reports', lazy: reports },
              { path: 'approvals', element: <Approvals /> },
              { path: 'workflows', lazy: workflows },
              { path: 'workflows/runs', lazy: workflows },
              { path: 'workflows/:workflowId', lazy: workflow },
              { path: 'inbox', element: <Moved from="/inbox" to="/approvals" /> },
              { path: 'runs', element: <Moved from="/runs" to="/workflows/runs" /> },
              { path: 'builder/~/workflows', element: <Moved from="/builder/~/workflows" to="/workflows" /> },
              { path: 'builder/workflow/:workflowId', element: <Moved from="/builder/workflow/" to="/workflows/" /> },
              // Settings and the builder load on first use: most visits never open them.
              { path: 'settings/:tab?', lazy: settings },
              { path: 'profile', lazy: profile },
              { path: 'publishing', lazy: publishing },
              { path: 'builder', lazy: builder },
              { path: 'compose', lazy: compose },
              { path: 'builder/~/:tab', lazy: builder },
              { path: 'builder/:object', lazy: builder },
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
