import { createElement, type ReactElement } from 'react';
import {
  BookOpen,
  Briefcase,
  CalendarRange,
  ChartColumn,
  Library,
  NotebookPen,
  Scale,
  TrendingUp,
  Building2,
  Calendar,
  CalendarCheck,
  CircleCheckBig,
  LayoutDashboard,
  ClipboardList,
  FileCheck,
  FileText,
  Folder,
  Home,
  Inbox,
  Landmark,
  LifeBuoy,
  Link2,
  List,
  Monitor,
  Package,
  Receipt,
  Settings,
  Shapes,
  ShoppingCart,
  Sparkles,
  Store,
  Table2,
  Truck,
  User,
  UserCheck,
  Users,
  Wallet,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

/**
 * Icons objects, screens and sidebar entries can name (metadata stores the name). A fixed set
 * keeps the bundle small; unknown names show a table.
 */
const ICONS: Readonly<Record<string, LucideIcon>> = {
  book: BookOpen,
  briefcase: Briefcase,
  'calendar-range': CalendarRange,
  chart: ChartColumn,
  landmark: Landmark,
  library: Library,
  'notebook-pen': NotebookPen,
  scale: Scale,
  'trending-up': TrendingUp,
  building: Building2,
  approvals: CircleCheckBig,
  calendar: Calendar,
  dashboard: LayoutDashboard,
  'calendar-check': CalendarCheck,
  clipboard: ClipboardList,
  'file-check': FileCheck,
  'file-text': FileText,
  folder: Folder,
  home: Home,
  inbox: Inbox,
  bank: Landmark,
  'life-buoy': LifeBuoy,
  link: Link2,
  list: List,
  monitor: Monitor,
  package: Package,
  receipt: Receipt,
  settings: Settings,
  shapes: Shapes,
  'shopping-cart': ShoppingCart,
  sparkles: Sparkles,
  store: Store,
  table: Table2,
  truck: Truck,
  user: User,
  'user-check': UserCheck,
  users: Users,
  wallet: Wallet,
  workflow: Workflow,
  wrench: Wrench,
};

export function iconFor(name: string | undefined): LucideIcon {
  return (name !== undefined ? ICONS[name] : undefined) ?? Table2;
}

/** An icon chosen by its name in metadata. */
export function IconByName({
  name,
  className,
  strokeWidth,
}: {
  name: string | undefined;
  className?: string;
  strokeWidth?: number;
}): ReactElement {
  return createElement(iconFor(name), {
    'aria-hidden': true,
    ...(className !== undefined ? { className } : {}),
    ...(strokeWidth !== undefined ? { strokeWidth } : {}),
  });
}

export const ICON_NAMES: readonly string[] = Object.keys(ICONS);
