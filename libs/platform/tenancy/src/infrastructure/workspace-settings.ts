import {
  DEFAULT_WORKSPACE_SETTINGS,
  workspaceSettingsSchema,
  type WorkspaceSettingsChange,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';
import { DomainError, isCurrencyCode, isRecord } from '@ew/shared/utils';
import type { TenantDatabase } from './database';
import { jsonb } from './sql';

/** A workspace's settings (ADR 0025), with the time zone also at the top for schedules. */
export type WorkspaceSettings = WorkspaceSettingsDoc & {
  /** IANA time zone, e.g. "Africa/Nairobi". Schedules fire in it. */
  readonly timeZone: string;
};

/** True for a time zone the runtime knows (IANA names, "UTC"). */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz);
  } catch {
    return false;
  }
}

/** Locale values a country suggests when a workspace is set up for it. */
export const COUNTRY_DEFAULTS: Readonly<Record<string, { baseCurrency: string; timeZone: string; weekStart?: 'monday' | 'sunday' }>> = {
  KE: { baseCurrency: 'KES', timeZone: 'Africa/Nairobi' },
  UG: { baseCurrency: 'UGX', timeZone: 'Africa/Kampala' },
  TZ: { baseCurrency: 'TZS', timeZone: 'Africa/Dar_es_Salaam' },
  RW: { baseCurrency: 'RWF', timeZone: 'Africa/Kigali' },
  NG: { baseCurrency: 'NGN', timeZone: 'Africa/Lagos' },
  GH: { baseCurrency: 'GHS', timeZone: 'Africa/Accra' },
  ZA: { baseCurrency: 'ZAR', timeZone: 'Africa/Johannesburg', weekStart: 'sunday' },
  GB: { baseCurrency: 'GBP', timeZone: 'Europe/London' },
  US: { baseCurrency: 'USD', timeZone: 'America/New_York', weekStart: 'sunday' },
  IN: { baseCurrency: 'INR', timeZone: 'Asia/Kolkata' },
  AE: { baseCurrency: 'AED', timeZone: 'Asia/Dubai' },
};

const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const LOGO_MAX = 262_144;

/** Settings of one workspace, read and changed by the platform (who may is up to the caller). */
export class WorkspaceSettingsStore {
  constructor(private readonly db: TenantDatabase) {}

  async get(tenantId: string): Promise<WorkspaceSettings> {
    const r = await this.db
      .appDbFor(tenantId)
      .selectFrom('ew.tenants')
      .select(['name', 'time_zone', 'settings'])
      .where('id', '=', tenantId)
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such workspace');
    const stored = isRecord(r.settings) ? r.settings : {};
    const section = (k: string): Record<string, unknown> => (isRecord(stored[k]) ? stored[k] : {});
    const doc = {
      name: r.name,
      business: { ...DEFAULT_WORKSPACE_SETTINGS.business, ...section('business') },
      locale: { ...DEFAULT_WORKSPACE_SETTINGS.locale, ...section('locale'), timeZone: r.time_zone },
      branding: { ...DEFAULT_WORKSPACE_SETTINGS.branding, ...section('branding') },
      start: { ...DEFAULT_WORKSPACE_SETTINGS.start, ...section('start') },
    };
    // Stored settings were checked when saved; a value that no longer fits falls back to the default.
    const parsed = workspaceSettingsSchema.safeParse(doc);
    const out = parsed.success
      ? parsed.data
      : { ...DEFAULT_WORKSPACE_SETTINGS, name: r.name, locale: { ...DEFAULT_WORKSPACE_SETTINGS.locale, timeZone: r.time_zone } };
    return { ...out, timeZone: out.locale.timeZone };
  }

  /**
   * Apply a partial change and save the result if all of it is valid. `canChangeBase` says whether
   * the base currency may still change (no converted amount exists yet).
   */
  async update(
    tenantId: string,
    change: WorkspaceSettingsChange,
    canChangeBase?: (from: string, to: string) => Promise<string | undefined>,
  ): Promise<WorkspaceSettings> {
    const current = await this.get(tenantId);
    // Choosing the country of a new workspace suggests its currency and clock, while they are
    // still the defaults and the change does not set them itself.
    const suggested: Partial<WorkspaceSettingsDoc['locale']> = {};
    const country = change.locale?.country;
    const hint = country !== undefined && country !== current.locale.country ? COUNTRY_DEFAULTS[country] : undefined;
    if (hint) {
      if (change.locale?.baseCurrency === undefined && current.locale.baseCurrency === 'USD' && current.locale.currencies.length === 0)
        suggested.baseCurrency = hint.baseCurrency;
      if (change.locale?.timeZone === undefined && current.locale.timeZone === 'UTC') suggested.timeZone = hint.timeZone;
      if (change.locale?.weekStart === undefined && hint.weekStart !== undefined) suggested.weekStart = hint.weekStart;
    }
    const next = {
      name: change.name ?? current.name,
      business: { ...current.business, ...(change.business ?? {}) },
      locale: { ...current.locale, ...suggested, ...(change.locale ?? {}) },
      branding: { ...current.branding, ...(change.branding ?? {}) },
      start: { ...current.start, ...(change.start ?? {}) },
    };
    // Empty text clears a value rather than storing "".
    for (const section of [next.business, next.locale, next.branding, next.start] as Record<string, unknown>[])
      for (const [k, v] of Object.entries(section)) if (v === '' || v === null) Reflect.deleteProperty(section, k);
    const parsed = workspaceSettingsSchema.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new DomainError('VALIDATION_FAILED', issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid settings', {
        field: issue?.path.join('.'),
      });
    }
    const s = parsed.data;
    if (!isTimeZone(s.locale.timeZone))
      throw new DomainError('VALIDATION_FAILED', `"${s.locale.timeZone}" is not a time zone (use a name like Africa/Nairobi)`, {
        field: 'locale.timeZone',
      });
    for (const c of [s.locale.baseCurrency, ...s.locale.currencies])
      if (!isCurrencyCode(c)) throw new DomainError('VALIDATION_FAILED', `${c} is not a currency`, { field: 'locale.currencies' });
    s.locale.currencies = [...new Set(s.locale.currencies.filter((c) => c !== s.locale.baseCurrency))].sort();
    if (s.locale.baseCurrency !== current.locale.baseCurrency && canChangeBase) {
      const why = await canChangeBase(current.locale.baseCurrency, s.locale.baseCurrency);
      if (why !== undefined) throw new DomainError('CONFLICT', why, { field: 'locale.baseCurrency' });
    }
    const { timeZone, ...locale } = s.locale;
    await this.db.appDb
      .updateTable('ew.tenants')
      .set({ name: s.name, time_zone: timeZone, settings: jsonb({ business: s.business, locale, branding: s.branding, start: s.start }) })
      .where('id', '=', tenantId)
      .execute();
    return this.get(tenantId);
  }

  async setTimeZone(tenantId: string, timeZone: string): Promise<WorkspaceSettings> {
    if (!isTimeZone(timeZone))
      throw new DomainError('VALIDATION_FAILED', `"${timeZone}" is not a time zone (use a name like Africa/Nairobi)`, {
        field: 'timeZone',
      });
    await this.db.appDb.updateTable('ew.tenants').set({ time_zone: timeZone }).where('id', '=', tenantId).execute();
    return this.get(tenantId);
  }

  /** The logo as a data URL, or null. */
  async logo(tenantId: string): Promise<string | null> {
    const r = await this.db.appDb.selectFrom('ew.tenants').select(['logo', 'logo_type']).where('id', '=', tenantId).executeTakeFirst();
    return r?.logo && r.logo_type ? `data:${r.logo_type};base64,${r.logo.toString('base64')}` : null;
  }

  /** Save a logo given as a data URL: PNG, JPEG or WebP up to 256 KB, checked by its bytes. */
  async setLogo(tenantId: string, dataUrl: string | null): Promise<string | null> {
    if (dataUrl === null) {
      await this.db.appDb.updateTable('ew.tenants').set({ logo: null, logo_type: null }).where('id', '=', tenantId).execute();
      return null;
    }
    const m = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) throw new DomainError('VALIDATION_FAILED', 'The logo must be a PNG, JPEG or WebP image', { field: 'logo' });
    const bytes = Buffer.from(m[2] ?? '', 'base64');
    const type = sniffImage(bytes);
    if (!type || !LOGO_TYPES.has(type))
      throw new DomainError('VALIDATION_FAILED', 'The logo must be a PNG, JPEG or WebP image (SVG can carry script)', { field: 'logo' });
    if (bytes.length > LOGO_MAX) throw new DomainError('VALIDATION_FAILED', 'The logo must be 256 KB or smaller', { field: 'logo' });
    await this.db.appDb.updateTable('ew.tenants').set({ logo: bytes, logo_type: type }).where('id', '=', tenantId).execute();
    return `data:${type};base64,${bytes.toString('base64')}`;
  }
}

/** The image type from the file's first bytes, whatever the data URL claims. */
function sniffImage(b: Buffer): string | undefined {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}
