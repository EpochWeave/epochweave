import { Button, cn } from '@ew/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, LifeBuoy, LogOut, PackageCheck, ScrollText, Store, Users, type LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router';
import { useApi, useCan, useMe } from '../session';

interface Item {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly needs?: string;
}

const ITEMS: readonly Item[] = [
  { to: '/clients', label: 'Clients', icon: Building2, needs: 'clients.read' },
  { to: '/access', label: 'My support access', icon: LifeBuoy, needs: 'support.access' },
  { to: '/modules', label: 'Module review', icon: PackageCheck, needs: 'modules.review' },
  { to: '/publishers', label: 'Publishers', icon: Store, needs: 'publishers.manage' },
  { to: '/staff', label: 'Staff', icon: Users, needs: 'staff.manage' },
  { to: '/log', label: 'Action log', icon: ScrollText },
];

/** The first page a staff member may open. */
export function Home(): ReactElement {
  const can = useCan();
  const first = ITEMS.find((i) => i.needs === undefined || can(i.needs));
  return <Navigate to={first?.to ?? '/log'} replace />;
}

/**
 * The console's frame. A dark rail like the product's, marked "Staff console" so nobody mistakes
 * it for a customer's workspace.
 */
export function Shell(): ReactElement {
  const me = useMe();
  const can = useCan();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const staff = me.data?.staff;
  return (
    <div className="flex min-h-svh flex-col bg-ground md:flex-row">
      <nav aria-label="Console" className="flex shrink-0 flex-col gap-4 bg-night px-3 py-4 text-night-ink md:min-h-svh md:w-60">
        <div className="flex flex-col gap-1 px-2">
          <p className="text-[15px] font-semibold">EpochWeave</p>
          <p className="w-fit rounded-sm bg-tint-amber px-1.5 py-0.5 text-[11.5px] font-medium text-tint-amber-ink">Staff console</p>
        </div>
        <ul className="flex flex-row flex-wrap gap-1 md:flex-col md:gap-px">
          {ITEMS.filter((i) => i.needs === undefined || can(i.needs)).map((i) => (
            <li key={i.to}>
              <NavLink
                to={i.to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm text-night-muted hover:bg-night-raised hover:text-night-ink',
                    isActive && 'bg-night-raised text-night-ink',
                  )
                }
              >
                <i.icon className="size-4" aria-hidden />
                {i.label}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="mt-auto flex flex-col gap-2 border-t border-night-raised px-2 pt-3 text-[13px]">
          {staff ? (
            <div className="flex flex-col">
              <span className="text-night-ink">{staff.name}</span>
              <span className="flex items-center gap-1 text-night-muted">
                <KeyRound className="size-3" aria-hidden /> {staff.roles.join(', ')}
              </span>
            </div>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="justify-start px-0 text-night-muted hover:bg-transparent hover:text-night-ink"
            onClick={() => {
              void api.signOut().finally(() => {
                qc.clear();
                void navigate('/sign-in', { replace: true });
              });
            }}
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </Button>
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col">
        <Outlet />
      </main>
    </div>
  );
}
