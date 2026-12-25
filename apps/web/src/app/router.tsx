import type { ReactElement } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { ForgotPassword, ResetPassword, SignIn, SignUp, SsoReturn } from '../pages/auth';
import { AcceptInvitation } from '../pages/invite';
import { RecordPage } from '../pages/record';
import { RecordList } from '../pages/records';
import { Home, RequireSession, WorkspaceHome, WorkspaceShell } from '../pages/shell';
import { Inbox, Runs } from '../pages/work';
import { ScreenPage } from '../pages/screen';
import { NotFound, RouteError } from '../pages/not-found';

const builder = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/builder')).Builder });
const workflow = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/workflows/editor')).WorkflowEditor,
});
const compose = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/compose/compose')).Compose });
const report = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/report')).ReportPage });
const profile = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/profile')).Profile });
const publishing = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/publishing')).Publishing,
});
const settings = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/settings/settings')).Settings,
});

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
      {
        path: '/w/:workspaceId',
        element: <WorkspaceShell />,
        children: [
          {
            // Inside the shell, so a broken or unknown page keeps the sidebar and a way back.
            errorElement: <RouteError />,
            children: [
              { index: true, element: <WorkspaceHome /> },
              { path: 'o/:object', element: <RecordList /> },
              { path: 'o/:object/:id', element: <RecordPage /> },
              { path: 's/:screen', element: <ScreenPage /> },
              { path: 'r/:report', lazy: report },
              { path: 'inbox', element: <Inbox /> },
              { path: 'runs', element: <Runs /> },
              // Settings and the builder load on first use: most visits never open them.
              { path: 'settings/:tab?', lazy: settings },
              { path: 'profile', lazy: profile },
              { path: 'publishing', lazy: publishing },
              { path: 'builder', lazy: builder },
              { path: 'compose', lazy: compose },
              { path: 'builder/~/:tab', lazy: builder },
              { path: 'builder/workflow/:workflowId', lazy: workflow },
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
