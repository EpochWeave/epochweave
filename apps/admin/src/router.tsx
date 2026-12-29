import { createBrowserRouter, type RouteObject } from 'react-router';
import { AccountPage, Accounts } from './pages/accounts';
import { Invite, SignIn } from './pages/auth';
import { ClientPage, Clients, MyAccess } from './pages/clients';
import { ConnectorPage, Connectors } from './pages/connectors';
import { Log } from './pages/log';
import { Interfaces } from './pages/interfaces';
import { Review, VersionPage } from './pages/modules';
import { PublisherPage, Publishers } from './pages/publishers';
import { Platform } from './pages/platform';
import { Home, Shell } from './pages/shell';
import { Staff } from './pages/staff';
import { RequireStaff } from './session';

export const routes: RouteObject[] = [
  { path: '/sign-in', element: <SignIn /> },
  { path: '/invite', element: <Invite /> },
  {
    element: <RequireStaff />,
    children: [
      {
        element: <Shell />,
        children: [
          { path: '/', element: <Home /> },
          { path: '/clients', element: <Clients /> },
          { path: '/clients/:id', element: <ClientPage /> },
          { path: '/access', element: <MyAccess /> },
          { path: '/accounts', element: <Accounts /> },
          { path: '/accounts/:id', element: <AccountPage /> },
          { path: '/platform', element: <Platform /> },
          { path: '/modules', element: <Review /> },
          { path: '/modules/:key/:version', element: <VersionPage /> },
          { path: '/connectors', element: <Connectors /> },
          { path: '/connectors/:key', element: <ConnectorPage /> },
          { path: '/interfaces', element: <Interfaces /> },
          { path: '/publishers', element: <Publishers /> },
          { path: '/publishers/:id', element: <PublisherPage /> },
          { path: '/staff', element: <Staff /> },
          { path: '/log', element: <Log /> },
          { path: '*', element: <p className="p-6 text-sm text-ink-muted">No such page.</p> },
        ],
      },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
