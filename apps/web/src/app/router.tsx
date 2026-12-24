import type { ReactElement } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { SignIn, SignUp } from '../pages/auth';
import { AcceptInvitation } from '../pages/invite';
import { RecordPage } from '../pages/record';
import { RecordList } from '../pages/records';
import { Home, RequireSession, WorkspaceHome, WorkspaceShell } from '../pages/shell';
import { Inbox, Runs } from '../pages/work';

const builder = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/builder')).Builder });
const workflow = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/workflows/editor')).WorkflowEditor,
});
const compose = async (): Promise<{ Component: () => ReactElement }> => ({ Component: (await import('../pages/compose/compose')).Compose });
const settings = async (): Promise<{ Component: () => ReactElement }> => ({
  Component: (await import('../pages/settings/settings')).Settings,
});

export const routes: RouteObject[] = [
  { path: '/sign-in', element: <SignIn /> },
  { path: '/sign-up', element: <SignUp /> },
  { path: '/invite/:token', element: <AcceptInvitation /> },
  {
    element: <RequireSession />,
    children: [
      { path: '/', element: <Home /> },
      {
        path: '/w/:workspaceId',
        element: <WorkspaceShell />,
        children: [
          { index: true, element: <WorkspaceHome /> },
          { path: 'o/:object', element: <RecordList /> },
          { path: 'o/:object/:id', element: <RecordPage /> },
          { path: 'inbox', element: <Inbox /> },
          { path: 'runs', element: <Runs /> },
          // Settings and the builder load on first use: most visits never open them.
          { path: 'settings/:tab?', lazy: settings },
          { path: 'builder', lazy: builder },
          { path: 'compose', lazy: compose },
          { path: 'builder/~/:tab', lazy: builder },
          { path: 'builder/workflow/:workflowId', lazy: workflow },
          { path: 'builder/:object', lazy: builder },
        ],
      },
    ],
  },
];

export const createRouter = (): ReturnType<typeof createBrowserRouter> => createBrowserRouter(routes);
