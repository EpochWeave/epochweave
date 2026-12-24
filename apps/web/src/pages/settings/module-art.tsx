import { cn } from '@ew/ui/components';
import {
  BookOpenCheck,
  Briefcase,
  Building2,
  CalendarDays,
  ChartLine,
  Factory,
  GraduationCap,
  HeartPulse,
  MessagesSquare,
  Package,
  Receipt,
  ShoppingCart,
  Sprout,
  Truck,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useId, type ReactElement } from 'react';
import { inkOn } from '../../reports/palette';

/** What the catalog knows about how a module looks. */
export interface ModuleLook {
  readonly key: string;
  readonly name: string;
  readonly publisher: string;
  readonly tier: string;
  readonly icon?: string;
  readonly accent?: string;
  readonly logo?: string;
  readonly banner?: string;
}

/** The module icons a manifest may name. */
const ICONS: Readonly<Record<string, LucideIcon>> = {
  ledger: BookOpenCheck,
  people: Users,
  cart: ShoppingCart,
  stock: Package,
  calendar: CalendarDays,
  briefcase: Briefcase,
  property: Building2,
  delivery: Truck,
  health: HeartPulse,
  school: GraduationCap,
  repairs: Wrench,
  analytics: ChartLine,
  support: MessagesSquare,
  receipt: Receipt,
  farm: Sprout,
  factory: Factory,
};

/** A steady colour for a module without one: the same key always gets the same calm hue. */
function hashedAccent(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${String(h)} 32% 40%)`;
}

/** Modules EpochWeave makes share one look: their accent, a woven pattern and a white mark. */
const isHouse = (m: ModuleLook): boolean => m.publisher === 'EpochWeave' && (m.tier === 'official' || m.tier === 'system');

/** A woven pattern: threads crossing at two angles, faint on the accent. */
function Weave({ id, scale }: { id: string; scale: number }): ReactElement {
  const s = 12 * scale;
  return (
    <svg aria-hidden className="absolute inset-0 size-full" preserveAspectRatio="none">
      <defs>
        <pattern id={id} width={s} height={s} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width={s / 2} height={s} fill="white" opacity="0.07" />
          <rect y={s / 2} width={s} height={s / 4} fill="white" opacity="0.06" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

function Mark({ m, className }: { m: ModuleLook; className: string }): ReactElement {
  const Icon = m.icon !== undefined ? ICONS[m.icon] : undefined;
  if (Icon) return <Icon aria-hidden className={className} strokeWidth={1.7} />;
  return <span className="font-semibold leading-none">{m.name.charAt(0).toUpperCase()}</span>;
}

/** A module's square tile: its logo, or the drawn mark. */
export function ModuleTile({ m, size = 'md' }: { m: ModuleLook; size?: 'sm' | 'md' | 'lg' }): ReactElement {
  const id = useId().replace(/:/g, '');
  const box = size === 'lg' ? 'size-16 rounded-2xl text-2xl' : size === 'sm' ? 'size-8 rounded-lg text-sm' : 'size-11 rounded-xl text-lg';
  const icon = size === 'lg' ? 'size-8' : size === 'sm' ? 'size-4' : 'size-5';
  if (m.logo !== undefined) return <img src={m.logo} alt="" className={cn(box, 'shrink-0 object-cover')} />;
  const accent = m.accent ?? hashedAccent(m.key);
  const ink = m.accent !== undefined ? inkOn(m.accent) : '#ffffff';
  return (
    <span
      aria-hidden
      className={cn(box, 'relative grid shrink-0 place-items-center overflow-hidden')}
      style={{ background: accent, color: ink }}
    >
      {isHouse(m) ? <Weave id={`t${id}`} scale={size === 'lg' ? 1 : 0.6} /> : null}
      <span className="relative grid place-items-center">
        <Mark m={m} className={icon} />
      </span>
    </span>
  );
}

/** A module's wide banner: its image, or the accent with the woven pattern and a large mark. */
export function ModuleBanner({ m }: { m: ModuleLook }): ReactElement {
  const id = useId().replace(/:/g, '');
  if (m.banner !== undefined) return <img src={m.banner} alt="" className="h-36 w-full rounded-xl object-cover" />;
  const accent = m.accent ?? hashedAccent(m.key);
  const ink = m.accent !== undefined ? inkOn(m.accent) : '#ffffff';
  return (
    <div aria-hidden className="relative h-36 w-full overflow-hidden rounded-xl" style={{ background: accent, color: ink }}>
      <Weave id={`b${id}`} scale={2} />
      <span className="absolute -right-6 -bottom-10 opacity-15">
        <Mark m={m} className="size-48" />
      </span>
    </div>
  );
}
