/** Schedules as people say them. They are kept as cron, which can also say what these cannot. */
export type Plan =
  | { readonly every: 'minutes'; readonly minutes: number }
  | { readonly every: 'hour'; readonly minute: number }
  | { readonly every: 'day'; readonly at: string }
  /** Days of the week, Sunday is 0. */
  | { readonly every: 'week'; readonly days: readonly number[]; readonly at: string }
  | { readonly every: 'month'; readonly date: number; readonly at: string };

/** Minutes that divide the hour, so that every wait is the same. */
export const MINUTES = [1, 5, 10, 15, 20, 30] as const;
/** From Monday, as a working week is read. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayName = (d: number): string => DAY[d] ?? '';

const two = (n: string | number): string => String(n).padStart(2, '0');
const inOrder = (days: readonly number[]): number[] => WEEK.filter((d) => days.includes(d));

export function cronOf(p: Plan): string {
  if (p.every === 'minutes') return p.minutes === 1 ? '* * * * *' : `*/${String(p.minutes)} * * * *`;
  if (p.every === 'hour') return `${String(p.minute)} * * * *`;
  const [h = '8', m = '0'] = p.at.split(':');
  const time = `${String(Number(m))} ${String(Number(h))}`;
  if (p.every === 'day') return `${time} * * *`;
  if (p.every === 'month') return `${time} ${String(p.date)} * *`;
  const days = inOrder(p.days);
  return `${time} * * ${days.join(',') === '1,2,3,4,5' ? '1-5' : days.join(',')}`;
}

/** The plan a schedule stands for, or undefined when it says more. */
export function planOf(cron: string): Plan | undefined {
  const [minute = '', hour = '', date = '', month = '', day = '', ...more] = cron.trim().split(/\s+/);
  if (month !== '*' || more.length > 0) return undefined;
  const anyDay = date === '*' && day === '*';
  if (hour === '*') {
    if (!anyDay) return undefined;
    const step = minute === '*' ? 1 : Number(/^\*\/(\d+)$/.exec(minute)?.[1]);
    if (MINUTES.some((m) => m === step)) return { every: 'minutes', minutes: step };
    return /^\d+$/.test(minute) ? { every: 'hour', minute: Number(minute) } : undefined;
  }
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return undefined;
  const at = `${two(hour)}:${two(minute)}`;
  if (anyDay) return { every: 'day', at };
  if (day === '*') return /^\d+$/.test(date) ? { every: 'month', date: Number(date), at } : undefined;
  if (date !== '*') return undefined;
  const days = day === '1-5' ? [1, 2, 3, 4, 5] : /^[0-7](,[0-7])*$/.test(day) ? day.split(',').map((d) => Number(d) % 7) : undefined;
  return days && { every: 'week', days: inOrder(days), at };
}

const listed = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

/** A schedule in words where it is a plain one ("Every weekday at 08:00"); undefined for the rest. */
export function scheduleText(cron: string): string | undefined {
  const p = planOf(cron);
  switch (p?.every) {
    case undefined:
      return undefined;
    case 'minutes':
      return p.minutes === 1 ? 'Every minute' : `Every ${String(p.minutes)} minutes`;
    case 'hour':
      return p.minute === 0 ? 'Every hour' : `Every hour, at ${String(p.minute)} past`;
    case 'day':
      return `Every day at ${p.at}`;
    case 'month':
      return `On day ${String(p.date)} of each month at ${p.at}`;
    case 'week':
      return `Every ${p.days.join() === '1,2,3,4,5' ? 'weekday' : listed(p.days.map(dayName))} at ${p.at}`;
  }
}
