import { ICON_NAMES, type FieldType, type IconName, type ReportProps } from '@ew/shared/contracts';
import { isIcon } from './icons';

/** What each icon stands for: the words people search it by, and the names of things that get it. */
export const ICON_WORDS: Readonly<Record<IconName, string>> = {
  user: 'person member client customer contact patient guest tenant driver',
  users: 'people members customers clients team group staff family household guests chama',
  'user-check': 'attendance employee worker technician assignment',
  contact: 'lead supplier vendor provider agent partner',
  'id-card': 'licence license identity badge pass membership registration',
  baby: 'child pupil infant',
  'hard-hat': 'site contractor construction project builder',
  'graduation-cap': 'student course class lesson training teacher subject exam grade',
  stethoscope: 'doctor consultation visit clinic diagnosis nurse',
  'chef-hat': 'chef cook kitchen recipe',
  handshake: 'hire deal rental lease agreement partnership opportunity',
  'hand-heart': 'donation charity volunteer donor care welfare',
  calendar: 'date day event schedule holiday meeting',
  'calendar-check': 'booking appointment reservation viewing',
  'calendar-range': 'period season term shift roster leave',
  'calendar-clock': 'deadline due reminder renewal',
  clock: 'hour time timesheet duration',
  repeat: 'subscription recurring cycle rotation round',
  history: 'log audit past',
  wallet: 'payment repayment instalment account balance budget',
  banknote: 'payout salary wage payroll loan cash takings income sale advance',
  coins: 'contribution saving share fee fine deposit penalty',
  'hand-coins': 'expense cost spending disbursement refund',
  'piggy-bank': 'savings fund',
  'credit-card': 'charge debit',
  receipt: 'invoice bill receipt',
  percent: 'discount tax rate commission interest',
  calculator: 'estimate quote quotation calculation reading',
  scale: 'case law legal matter dispute weight',
  landmark: 'bank court government authority',
  'file-text': 'document paper letter report policy',
  'file-check': 'certificate permit approval inspection',
  'file-pen': 'contract application form tender',
  clipboard: 'order request job work requisition',
  'clipboard-check': 'check assessment test survey result',
  list: 'line item entry row detail',
  'list-checks': 'task step todo activity checklist',
  'notebook-pen': 'note journal diary',
  book: 'book lesson chapter publication',
  library: 'collection catalogue register',
  folder: 'file folder record category',
  archive: 'archive storage',
  bookmark: 'type kind label',
  package: 'product parcel delivery good',
  boxes: 'stock inventory material supply batch',
  'shopping-cart': 'purchase cart basket',
  'shopping-bag': 'shop retail bag',
  tag: 'price brand model offer promotion',
  gift: 'gift reward voucher',
  shirt: 'garment clothes clothing laundry uniform fabric',
  sofa: 'furniture',
  smartphone: 'phone device handset mobile',
  laptop: 'computer laptop software system',
  printer: 'print printing printer',
  camera: 'photo shoot photography gallery',
  flask: 'sample laboratory lab chemical experiment',
  recycle: 'waste recycling collection return',
  briefcase: 'business engagement service employment vacancy position',
  wrench: 'repair service maintenance fix mechanic',
  hammer: 'tool workshop carpentry',
  drill: 'equipment tool machine',
  cog: 'part spare machine component setting',
  key: 'key rental access lock',
  scissors: 'salon barber haircut stylist beauty tailor',
  'washing-machine': 'laundry wash washing cleaning',
  paintbrush: 'paint decoration design',
  lightbulb: 'idea suggestion',
  zap: 'power electricity meter energy',
  droplets: 'water spray irrigation',
  truck: 'delivery dispatch lorry trip transport shipment freight',
  car: 'vehicle car taxi',
  bike: 'bicycle bike motorbike boda rider',
  bus: 'bus shuttle matatu fleet',
  plane: 'flight travel tour trip',
  ship: 'ship boat cargo container import',
  fuel: 'fuel petrol diesel',
  gauge: 'mileage speed meter performance',
  'map-pin': 'location address place branch stop area plot',
  map: 'territory region zone map land',
  route: 'route journey itinerary',
  'square-parking': 'parking bay',
  undo: 'return refund reversal',
  home: 'house home property listing',
  building: 'company office building organisation organization business apartment unit',
  store: 'shop store branch outlet stall',
  warehouse: 'warehouse depot yard godown',
  school: 'school college',
  hospital: 'hospital ward facility',
  hotel: 'hotel lodge',
  church: 'church congregation parish service',
  bed: 'room bed accommodation stay',
  'door-open': 'room gate visitor visit entry',
  armchair: 'seat chair chairs',
  tent: 'tent camp event decoration',
  globe: 'country website site domain',
  utensils: 'meal menu dish food restaurant dining',
  coffee: 'drink tea coffee beverage',
  cake: 'cake bakery pastry birthday',
  milk: 'milk dairy milking',
  egg: 'egg eggs',
  beef: 'meat butchery livestock cow cattle',
  fish: 'fish',
  wheat: 'crop harvest grain feed ingredient',
  sprout: 'plant seed seedling planting garden field',
  trees: 'tree forest farm',
  tractor: 'tractor farm ploughing',
  'paw-print': 'animal pet dog cat goat',
  bird: 'bird poultry chicken flock',
  'heart-pulse': 'health vital treatment admission',
  pill: 'medicine drug prescription medication',
  syringe: 'vaccine vaccination injection',
  activity: 'activity monitoring',
  dumbbell: 'gym workout exercise fitness session',
  message: 'message comment chat feedback conversation reply',
  phone: 'call phone',
  mail: 'email letter mail newsletter',
  inbox: 'enquiry inquiry inbox request',
  megaphone: 'campaign announcement advert marketing notice',
  'life-buoy': 'support help issue ticket',
  ticket: 'ticket coupon',
  'concierge-bell': 'service reception table',
  star: 'review rating feedback favourite',
  link: 'link',
  chart: 'figure report statistic',
  'trending-up': 'growth progress forecast',
  'chart-pie': 'share breakdown',
  dashboard: 'dashboard overview',
  target: 'goal target kpi plan',
  trophy: 'competition winner tournament',
  award: 'award achievement qualification',
  'shield-check': 'insurance warranty claim guarantee safety security',
  'triangle-alert': 'incident damage complaint accident risk fault problem',
  flag: 'milestone flag stage',
  shapes: 'shape',
  layers: 'level layer version section',
  box: 'box asset thing',
  table: 'table',
  music: 'music song instrument',
  palette: 'colour color art',
  monitor: 'screen display',
};

/** Named one way by most: these win over other icons that share the word. */
const FIRST: Readonly<Record<string, IconName>> = {
  service: 'wrench',
  tool: 'hammer',
  room: 'bed',
  shop: 'store',
  delivery: 'truck',
  laundry: 'washing-machine',
  payment: 'wallet',
  sale: 'banknote',
  report: 'chart',
  return: 'undo',
};

const BY_WORD: ReadonlyMap<string, IconName> = new Map([
  ...[...ICON_NAMES].reverse().flatMap((name) => ICON_WORDS[name].split(' ').map((word): [string, IconName] => [word, name])),
  ...Object.entries(FIRST),
]);

/** For names no word of which is known: told apart by a steady choice among these. */
const PLAIN: readonly IconName[] = ['box', 'layers', 'bookmark', 'folder', 'shapes', 'star', 'flag', 'archive'];

const singular = (word: string): string[] => [word, word.replace(/ies$/, 'y'), word.replace(/es$/, ''), word.replace(/s$/, '')];

/** The icon a name suggests. The last word says what a thing is ("Hire line" is a line), so it is tried first. */
function byWords(label: string): IconName | undefined {
  const words = label
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w !== '');
  for (const word of words.reverse())
    for (const form of singular(word)) {
      const hit = BY_WORD.get(form);
      if (hit) return hit;
    }
  return undefined;
}

function byFields(types: readonly FieldType[]): IconName | undefined {
  if (types.includes('email') || types.includes('phone')) return 'contact';
  if (types.includes('money')) return 'receipt';
  if (types.includes('datetime')) return 'calendar-clock';
  return undefined;
}

/** An object's icon: the one it was given, else what its name or its fields suggest. */
export function objectIcon(
  o: { readonly icon?: string | undefined; readonly labelSingular: string },
  fields: () => readonly FieldType[] = () => [],
): string {
  if (isIcon(o.icon)) return o.icon;
  const found = byWords(o.labelSingular) ?? byFields(fields());
  if (found) return found;
  const sum = Array.from(o.labelSingular, (c) => c.charCodeAt(0)).reduce((n, c) => n + c, 0);
  return PLAIN[sum % PLAIN.length] ?? 'box';
}

const SHOWN: Partial<Record<ReportProps['elements'][number]['kind'], IconName>> = {
  line: 'trending-up',
  area: 'trending-up',
  donut: 'chart-pie',
  treemap: 'chart-pie',
  gauge: 'gauge',
  progress: 'target',
  table: 'list',
  statement: 'file-text',
};

/** A report's icon: the one it was given, else what its first chart or list looks like. */
export function reportIcon(r: Pick<ReportProps, 'icon' | 'kind' | 'elements'>): string {
  if (isIcon(r.icon)) return r.icon;
  if (r.kind === 'dashboard') return 'dashboard';
  const main = r.elements.find((e) => e.hidden !== true && e.kind !== 'kpi' && e.kind !== 'text');
  return (main && SHOWN[main.kind]) ?? 'chart';
}
