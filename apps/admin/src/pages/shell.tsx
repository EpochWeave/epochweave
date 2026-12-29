import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Hint,
  Sheet,
  SheetContent,
  SheetTitle,
  cn,
  Mark,
} from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  LayoutTemplate,
  LifeBuoy,
  LogOut,
  Menu as MenuIcon,
  PackageCheck,
  Plug,
  ScrollText,
  ShieldCheck,
  Store,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { initials } from '../kit';
import { useApi, useCan, useMe } from '../session';

interface Item {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly needs?: string;
}

const ITEMS: readonly Item[] = [
  { to: '/clients', label: 'Clients', icon: Building2, needs: 'clients.read' },
  { to: '/accounts', label: 'Customer accounts', icon: UserRound, needs: 'accounts.read' },
  { to: '/access', label: 'My support access', icon: LifeBuoy, needs: 'support.access' },
  { to: '/modules', label: 'Module review', icon: PackageCheck, needs: 'modules.review' },
  { to: '/connectors', label: 'Connectors', icon: Plug, needs: 'connectors.manage' },
  { to: '/interfaces', label: 'Interfaces', icon: LayoutTemplate, needs: 'interfaces.review' },
  { to: '/publishers', label: 'Publishers', icon: Store, needs: 'publishers.manage' },
  { to: '/staff', label: 'Staff', icon: Users, needs: 'staff.manage' },
  { to: '/platform', label: 'Platform', icon: Activity, needs: 'health.read' },
  { to: '/log', label: 'Action log', icon: ScrollText },
];

/** The first page a staff member may open. */
export function Home(): ReactElement {
  const can = useCan();
  const first = ITEMS.find((i) => i.needs === undefined || can(i.needs));
  return <Navigate to={first?.to ?? '/log'} replace />;
}

const ROLE: Record<string, string> = { owner: 'Owner', reviewer: 'Reviewer', support: 'Support', operations: 'Operations' };

/**
 * The console's frame: the product's own rail and sheet, with a small amber shield under the mark
 * so nobody mistakes it for a customer's workspace.
 */
export function Shell(): ReactElement {
  const me = useMe();
  const can = useCan();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  const waiting = useQuery({
    queryKey: ['queue', 'waiting'],
    queryFn: () => api.queue('waiting'),
    enabled: can('modules.review'),
    staleTime: 30_000,
  });
  const items = ITEMS.filter((i) => i.needs === undefined || can(i.needs));
  const staff = me.data?.staff;
  const signOut = () => {
    void api.signOut().finally(() => {
      qc.clear();
      void navigate('/sign-in', { replace: true });
    });
  };
  const here = (to: string) => loc.pathname === to || loc.pathname.startsWith(`${to}/`);
  const count = waiting.data?.length ?? 0;
  return (
    <div className="flex h-dvh flex-col bg-ground text-ink">
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-16 shrink-0 flex-col items-center gap-1.5 overflow-y-auto bg-night py-3.5 md:flex">
          <Link to="/" aria-label="Console home" className="grid size-10 place-items-center">
            <Mark className="size-[30px] text-night-ink" />
          </Link>
          <Hint content="Staff console" side="right">
            <span
              role="img"
              aria-label="Staff console"
              className="mb-3 grid size-[22px] place-items-center rounded-[7px] bg-brand/15 text-brand"
            >
              <ShieldCheck aria-hidden className="size-[13px]" strokeWidth={2.2} />
            </span>
          </Hint>
          <nav aria-label="Console" className="flex flex-col items-center gap-1">
            {items.map((i) => (
              <Hint key={i.to} content={i.to === '/modules' && count > 0 ? `${i.label}, ${String(count)} waiting` : i.label} side="right">
                <Link
                  to={i.to}
                  aria-label={i.label}
                  aria-current={here(i.to) ? 'page' : undefined}
                  className={cn(
                    'relative grid size-10 place-items-center rounded-[11px] transition-colors',
                    here(i.to) ? 'bg-brand text-brand-ink' : 'text-night-muted hover:bg-night-raised hover:text-white',
                  )}
                >
                  <i.icon aria-hidden className="size-[1.15rem]" strokeWidth={1.8} />
                  {i.to === '/modules' && count > 0 && !here(i.to) ? (
                    <span
                      aria-hidden
                      className="absolute right-[7px] top-[7px] size-2 rounded-full bg-brand shadow-[0_0_0_2px_var(--color-night)]"
                    />
                  ) : null}
                </Link>
              </Hint>
            ))}
          </nav>
          <span className="flex-1" />
          {staff ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${staff.name}, your account`}
                  className="mt-1.5 grid size-8 place-items-center rounded-full bg-night-raised text-xs font-semibold text-night-ink outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {initials(staff.name)}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" className="w-60">
                <DropdownMenuLabel className="flex flex-col gap-0.5">
                  <span className="font-semibold text-ink">{staff.name}</span>
                  <span className="text-xs font-normal text-ink-muted">{staff.email}</span>
                  <span className="text-xs font-normal text-ink-muted">{staff.roles.map((r) => ROLE[r] ?? r).join(', ')}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={signOut}>
                  <LogOut aria-hidden />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:p-3">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-rule bg-paper px-3 md:hidden">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open navigation"
              onClick={() => {
                setMenu(true);
              }}
            >
              <MenuIcon aria-hidden />
            </Button>
            <Mark className="size-6" />
            <p className="flex-1 truncate font-semibold">Staff console</p>
          </div>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper md:rounded-sheet md:shadow-sheet">
            <Outlet />
          </main>
        </div>
      </div>
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="left" className="w-72 p-3">
          <SheetTitle className="px-2.5 pb-2 pt-1 text-sm font-semibold">Staff console</SheetTitle>
          <nav aria-label="Console" className="flex flex-col gap-0.5">
            {items.map((i) => (
              <Link
                key={i.to}
                to={i.to}
                aria-current={here(i.to) ? 'page' : undefined}
                onClick={() => {
                  setMenu(false);
                }}
                className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-ink hover:bg-sunken aria-[current=page]:bg-sunken aria-[current=page]:font-semibold"
              >
                <i.icon aria-hidden className="size-4" />
                {i.label}
              </Link>
            ))}
            <button type="button" onClick={signOut} className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-ink hover:bg-sunken">
              <LogOut aria-hidden className="size-4" />
              Sign out
            </button>
          </nav>
        </SheetContent>
      </Sheet>
    </div>
  );
}
