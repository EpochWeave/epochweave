import { DATE_FORMATS, NUMBER_FORMATS } from '@ew/shared/contracts';

/** What a format looks like, shown beside its name. */
const DATE_EXAMPLE: Record<(typeof DATE_FORMATS)[number], string> = {
  'DD/MM/YYYY': '24/12/2026',
  'MM/DD/YYYY': '12/24/2026',
  'YYYY-MM-DD': '2026-12-24',
  'D MMM YYYY': '24 Dec 2026',
};
export const dateOptions = DATE_FORMATS.map((d) => ({ value: d, label: DATE_EXAMPLE[d] }));
export const numberOptions = NUMBER_FORMATS.map((n) => ({ value: n, label: n.replace(' ', ' ') }));
export const timeOptions = [
  { value: '24h', label: '24-hour (14:30)' },
  { value: '12h', label: '12-hour (2:30 PM)' },
];
export const weekOptions = [
  { value: 'monday', label: 'Monday' },
  { value: 'sunday', label: 'Sunday' },
  { value: 'saturday', label: 'Saturday' },
];
