import type { DATE_FORMATS, NUMBER_FORMATS, TIME_FORMATS, WEEK_STARTS } from '@ew/shared/contracts';

/** What choosing a country suggests (spec workspace-start section 2); people change any of it. */
export interface CountryDefaults {
  readonly timeZone: string;
  readonly currency: string;
  readonly weekStart: (typeof WEEK_STARTS)[number];
  readonly dateFormat: (typeof DATE_FORMATS)[number];
  readonly numberFormat: (typeof NUMBER_FORMATS)[number];
  readonly timeFormat: (typeof TIME_FORMATS)[number];
}

/**
 * Usual settings in the countries offered. Where a country writes dates in a way the platform has
 * no format for (DD.MM.YYYY), the nearest day-first format stands in.
 */
export const COUNTRY_DEFAULTS: Readonly<Record<string, CountryDefaults>> = {
  KE: {
    timeZone: 'Africa/Nairobi',
    currency: 'KES',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '24h',
  },
  UG: {
    timeZone: 'Africa/Kampala',
    currency: 'UGX',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '24h',
  },
  TZ: {
    timeZone: 'Africa/Dar_es_Salaam',
    currency: 'TZS',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '24h',
  },
  RW: {
    timeZone: 'Africa/Kigali',
    currency: 'RWF',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '24h',
  },
  ET: {
    timeZone: 'Africa/Addis_Ababa',
    currency: 'ETB',
    weekStart: 'sunday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  NG: {
    timeZone: 'Africa/Lagos',
    currency: 'NGN',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  GH: {
    timeZone: 'Africa/Accra',
    currency: 'GHS',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  ZA: {
    timeZone: 'Africa/Johannesburg',
    currency: 'ZAR',
    weekStart: 'sunday',
    dateFormat: 'YYYY-MM-DD',
    numberFormat: '1 234,56',
    timeFormat: '24h',
  },
  EG: {
    timeZone: 'Africa/Cairo',
    currency: 'EGP',
    weekStart: 'saturday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  GB: {
    timeZone: 'Europe/London',
    currency: 'GBP',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '24h',
  },
  US: {
    timeZone: 'America/New_York',
    currency: 'USD',
    weekStart: 'sunday',
    dateFormat: 'MM/DD/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  CA: {
    timeZone: 'America/Toronto',
    currency: 'CAD',
    weekStart: 'sunday',
    dateFormat: 'YYYY-MM-DD',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  IN: {
    timeZone: 'Asia/Kolkata',
    currency: 'INR',
    weekStart: 'sunday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  AE: {
    timeZone: 'Asia/Dubai',
    currency: 'AED',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
  DE: {
    timeZone: 'Europe/Berlin',
    currency: 'EUR',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1.234,56',
    timeFormat: '24h',
  },
  FR: {
    timeZone: 'Europe/Paris',
    currency: 'EUR',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1 234,56',
    timeFormat: '24h',
  },
  NL: {
    timeZone: 'Europe/Amsterdam',
    currency: 'EUR',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1.234,56',
    timeFormat: '24h',
  },
  AU: {
    timeZone: 'Australia/Sydney',
    currency: 'AUD',
    weekStart: 'monday',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    timeFormat: '12h',
  },
};

/** The countries offered, in the order shown. */
export const COUNTRIES = Object.keys(COUNTRY_DEFAULTS);

export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
}

export function currencyCodes(): string[] {
  try {
    return Intl.supportedValuesOf('currency');
  } catch {
    return ['KES', 'USD', 'EUR', 'GBP'];
  }
}
