import { Button, FormField, Input, OptionSelect, useToast } from '@ew/ui/components';
import { formatMoney } from '@ew/ui/components';
import { DATE_FORMATS, NUMBER_FORMATS, type WorkspaceSettingsChange } from '@ew/shared/contracts';
import { useEffect, useState, type ReactElement } from 'react';
import { ErrorNote } from '../../app/ui';
import { SettingRow, SettingsGroup, SettingsPage } from './rows';
import { useRead, useWorkspace, useWrite, type WorkspaceSettings } from '../../app/workspace';
import { contrast, inkOn, isHex, PRESETS, presetModes, resolvePalette, weakContrast } from '../../reports/palette';

const zones = (): string[] => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
};
const currencies = (): string[] => {
  try {
    return Intl.supportedValuesOf('currency');
  } catch {
    return ['KES', 'USD', 'EUR', 'GBP'];
  }
};
const currencyName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
};
const COUNTRIES = ['KE', 'UG', 'TZ', 'RW', 'ET', 'NG', 'GH', 'ZA', 'EG', 'GB', 'US', 'CA', 'IN', 'AE', 'DE', 'FR', 'NL', 'AU'];
const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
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

/**
 * Save part of the workspace settings. The row that changed says "Saved" for a moment; an error
 * names the field.
 */
function useSettingsSave(): { save: (change: WorkspaceSettingsChange, key: string) => void; saved: string | undefined; error: unknown } {
  const write = useWrite<WorkspaceSettingsChange, WorkspaceSettings>('workspace.update');
  const [saved, setSaved] = useState<string>();
  useEffect(() => {
    if (saved === undefined) return;
    const t = setTimeout(() => {
      setSaved(undefined);
    }, 2500);
    return () => {
      clearTimeout(t);
    };
  }, [saved]);
  return {
    save: (change, key) => {
      setSaved(undefined);
      write.mutate(change, {
        onSuccess: () => {
          setSaved(key);
        },
      });
    },
    saved,
    error: write.error,
  };
}

/** A text input saved when you leave it, if it changed. */
function TextInput({
  p,
  value,
  onSave,
  disabled,
  type = 'text',
  placeholder,
}: {
  p: { id: string; 'aria-describedby'?: string };
  value: string | undefined;
  onSave: (v: string) => void;
  disabled: boolean;
  type?: string;
  placeholder?: string;
}): ReactElement {
  const [draft, setDraft] = useState(value ?? '');
  return (
    <Input
      {...p}
      type={type}
      value={draft}
      disabled={disabled}
      {...(placeholder !== undefined ? { placeholder } : {})}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (draft.trim() !== (value ?? '')) onSave(draft.trim());
      }}
    />
  );
}

/** Settings > General: who the business is and how to reach it, beside how an invoice shows it. */
export function GeneralSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save, saved, error } = useSettingsSave();
  const off = !can('manageMetadata');
  const b = settings.business;
  const a = b.address ?? {};
  const text = (
    key: string,
    label: string,
    value: string | undefined,
    onSave: (v: string) => void,
    extra: { description?: string; type?: string; placeholder?: string } = {},
  ) => (
    <SettingRow label={label} description={extra.description} saved={saved === key}>
      {(p) => (
        <TextInput
          p={p}
          value={value}
          disabled={off}
          onSave={onSave}
          {...(extra.type !== undefined ? { type: extra.type } : {})}
          {...(extra.placeholder !== undefined ? { placeholder: extra.placeholder } : {})}
        />
      )}
    </SettingRow>
  );
  const address = (k: keyof typeof a) => (v: string) => {
    save({ business: { address: { ...a, [k]: v || undefined } } }, 'address');
  };
  return (
    <SettingsPage
      crumb="Settings › Workspace"
      title="General"
      lede="Who the business is and how to reach it. Invoices, receipts and statements print these details."
    >
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-8">
          <SettingsGroup title="Business">
            {text(
              'name',
              'Workspace name',
              settings.name,
              (v) => {
                save({ name: v }, 'name');
              },
              {
                description: 'Shown in the sidebar and in emails.',
              },
            )}
            {text('legalName', 'Legal name', b.legalName, (v) => {
              save({ business: { legalName: v } }, 'legalName');
            })}
            {text(
              'tradingName',
              'Trading name',
              b.tradingName,
              (v) => {
                save({ business: { tradingName: v } }, 'tradingName');
              },
              {
                description: 'If customers know you by another name.',
              },
            )}
            {text(
              'taxNumber',
              'Tax number',
              b.taxNumber,
              (v) => {
                save({ business: { taxNumber: v } }, 'taxNumber');
              },
              {
                description: 'Printed on tax invoices (KRA PIN in Kenya).',
              },
            )}
            {text('registrationNumber', 'Registration number', b.registrationNumber, (v) => {
              save({ business: { registrationNumber: v } }, 'registrationNumber');
            })}
          </SettingsGroup>
          <SettingsGroup title="Contact">
            {text(
              'email',
              'Email',
              b.email,
              (v) => {
                save({ business: { email: v } }, 'email');
              },
              { type: 'email' },
            )}
            {text(
              'phone',
              'Phone',
              b.phone,
              (v) => {
                save({ business: { phone: v } }, 'phone');
              },
              { type: 'tel' },
            )}
            {text(
              'website',
              'Website',
              b.website,
              (v) => {
                save({ business: { website: v } }, 'website');
              },
              {
                type: 'url',
                placeholder: 'https://',
              },
            )}
            <SettingRow label="Address" saved={saved === 'address'} top>
              {(p) => (
                <div className="grid gap-2">
                  <TextInput p={p} value={a.line1} disabled={off} onSave={address('line1')} placeholder="Building and street" />
                  <Input
                    aria-label="Address, second line"
                    defaultValue={a.line2 ?? ''}
                    disabled={off}
                    placeholder="Second line"
                    onBlur={(e) => {
                      if (e.target.value.trim() !== (a.line2 ?? '')) address('line2')(e.target.value.trim());
                    }}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      aria-label="City"
                      defaultValue={a.city ?? ''}
                      disabled={off}
                      placeholder="City"
                      onBlur={(e) => {
                        if (e.target.value.trim() !== (a.city ?? '')) address('city')(e.target.value.trim());
                      }}
                    />
                    <Input
                      aria-label="Postal code"
                      defaultValue={a.postalCode ?? ''}
                      disabled={off}
                      placeholder="Postal code"
                      onBlur={(e) => {
                        if (e.target.value.trim() !== (a.postalCode ?? '')) address('postalCode')(e.target.value.trim());
                      }}
                    />
                  </div>
                  <OptionSelect
                    aria-label="Country of the address"
                    disabled={off}
                    value={a.country ?? ''}
                    placeholder="Country"
                    onValueChange={(v) => {
                      save({ business: { address: { ...a, country: v } } }, 'address');
                    }}
                    options={COUNTRIES.map((c) => ({ value: c, label: countryName(c) }))}
                  />
                </div>
              )}
            </SettingRow>
          </SettingsGroup>
          {error ? <ErrorNote error={error} /> : null}
        </div>
        <InvoicePreview />
      </div>
    </SettingsPage>
  );
}

/** How a document shows the business: the details as they are saved now. */
function InvoicePreview(): ReactElement {
  const { settings } = useWorkspace();
  const logo = useRead<{ logo: string | null }>('workspace.logo').data?.logo ?? null;
  const b = settings.business;
  const a = b.address ?? {};
  const accent = settings.branding.accent ?? '#1b252f';
  const place = [[a.city, a.postalCode].filter(Boolean).join(' '), a.country ? countryName(a.country) : ''].filter(Boolean).join(', ');
  return (
    <aside aria-label="How an invoice shows it" className="xl:sticky xl:top-6">
      <p className="mb-2 text-[13px] text-ink-muted">How an invoice shows it</p>
      <div className="rounded-xl border border-hairline bg-surface p-[18px] text-[12.5px] leading-relaxed shadow-[0_8px_24px_rgba(21,29,42,0.06)]">
        <div className="mb-4 flex items-start justify-between">
          {logo ? (
            <img src={logo} alt="" className="size-10 rounded-lg object-contain" />
          ) : (
            <span className="grid size-10 place-items-center rounded-lg font-bold" style={{ background: accent, color: inkOn(accent) }}>
              {(b.tradingName ?? settings.name).charAt(0).toUpperCase()}
            </span>
          )}
          <span className="text-right text-ink-muted">
            Invoice
            <br />
            <b className="text-[13px] text-ink">INV-0001</b>
          </span>
        </div>
        <b className="text-[13.5px] text-ink">{b.legalName ?? settings.name}</b>
        {a.line1 ? <p>{a.line1}</p> : null}
        {a.line2 ? <p>{a.line2}</p> : null}
        {place ? <p>{place}</p> : null}
        {b.email || b.phone ? <p>{[b.email, b.phone].filter(Boolean).join(' · ')}</p> : null}
        {b.taxNumber ? <p className="text-ink-muted">Tax number {b.taxNumber}</p> : null}
        <div className="my-3.5 h-px bg-hairline" />
        <div className="flex justify-between">
          <span className="text-ink-muted">Total</span>
          <b>{formatMoney({ amount: '13480', currency: settings.locale.baseCurrency })}</b>
        </div>
      </div>
    </aside>
  );
}

/** Settings > Regional and currency: the base currency, the calendar and the formats. */
export function RegionalSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save, saved, error } = useSettingsSave();
  const off = !can('manageMetadata');
  const l = settings.locale;
  const [adding, setAdding] = useState('');
  const [month = '01', day = '01'] = l.fiscalYearStart.split('-');
  const select = (
    key: string,
    label: string,
    value: string,
    options: { value: string; label: string }[],
    onChange: (v: string) => void,
    description?: string,
  ) => (
    <SettingRow label={label} description={description} saved={saved === key}>
      {(p) => <OptionSelect {...p} disabled={off} value={value} onValueChange={onChange} options={options} />}
    </SettingRow>
  );
  return (
    <SettingsPage
      crumb="Settings › Workspace"
      title="Regional and currency"
      lede={`The currency the books are kept in, and how dates and numbers look to everyone in ${settings.name}. People can still pick their own formats in their profile.`}
    >
      <SettingsGroup
        title="Currency"
        description="Every report is in the base currency. Amounts in other currencies convert at the day’s rate."
      >
        {select(
          'baseCurrency',
          'Base currency',
          l.baseCurrency,
          currencies().map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` })),
          (v) => {
            save({ locale: { baseCurrency: v } }, 'baseCurrency');
          },
          'What the books and reports are kept in. It is fixed once amounts have been converted to it.',
        )}
        <SettingRow label="Other currencies" description="Invoices, bills and payments can use these." saved={saved === 'currencies'}>
          {(p) => (
            <div className="flex flex-wrap items-center gap-1.5">
              <ul aria-label="Other currencies" className="contents">
                {l.currencies.length === 0 ? <li className="text-sm text-ink-muted">None yet</li> : null}
                {l.currencies.map((c) => (
                  <li key={c} className="flex h-7 items-center gap-1 rounded-md border border-rule pr-1 pl-2.5 text-[13px]">
                    {c}
                    {off ? null : (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Stop using ${c}`}
                        onClick={() => {
                          save({ locale: { currencies: l.currencies.filter((x) => x !== c) } }, 'currencies');
                        }}
                      >
                        ×
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {off ? null : (
                <OptionSelect
                  {...p}
                  size="sm"
                  className="w-auto min-w-36"
                  value={adding}
                  placeholder="Add currency"
                  onValueChange={(v) => {
                    setAdding('');
                    save({ locale: { currencies: [...l.currencies, v] } }, 'currencies');
                  }}
                  options={currencies()
                    .filter((c) => c !== l.baseCurrency && !l.currencies.includes(c))
                    .map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` }))}
                />
              )}
            </div>
          )}
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Time and calendar">
        {select(
          'country',
          'Country',
          l.country ?? '',
          COUNTRIES.map((c) => ({ value: c, label: countryName(c) })),
          (v) => {
            save({ locale: { country: v } }, 'country');
          },
          'Suggests the currency and time zone of a new workspace.',
        )}
        {select(
          'timeZone',
          'Time zone',
          l.timeZone,
          [...new Set([l.timeZone, ...zones()])].map((z) => ({ value: z, label: z.replace(/_/g, ' ').replace('/', ' / ') })),
          (v) => {
            save({ locale: { timeZone: v } }, 'timeZone');
          },
          'Scheduled workflows run by this clock.',
        )}
        <SettingRow label="Fiscal year starts" description="Reports can show the fiscal year from this day." saved={saved === 'fiscal'}>
          {(p) => (
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <OptionSelect
                {...p}
                disabled={off}
                value={month}
                onValueChange={(m) => {
                  save({ locale: { fiscalYearStart: `${m}-${day}` } }, 'fiscal');
                }}
                options={MONTH_NAMES.map((n, i) => ({ value: String(i + 1).padStart(2, '0'), label: n }))}
              />
              <OptionSelect
                aria-label="Day"
                disabled={off}
                value={day}
                onValueChange={(d) => {
                  save({ locale: { fiscalYearStart: `${month}-${d}` } }, 'fiscal');
                }}
                options={Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => ({
                  value: d,
                  label: String(Number(d)),
                }))}
              />
            </div>
          )}
        </SettingRow>
        {select('weekStart', 'Weeks start on', l.weekStart, weekOptions, (v) => {
          save({ locale: { weekStart: v as typeof l.weekStart } }, 'weekStart');
        })}
      </SettingsGroup>
      <SettingsGroup title="Formats" description="Shown as they will look. Exports and documents sent to customers always use these.">
        {select('dateFormat', 'Dates', l.dateFormat, dateOptions, (v) => {
          save({ locale: { dateFormat: v as typeof l.dateFormat } }, 'dateFormat');
        })}
        {select('timeFormat', 'Times', l.timeFormat, timeOptions, (v) => {
          save({ locale: { timeFormat: v as typeof l.timeFormat } }, 'timeFormat');
        })}
        {select('numberFormat', 'Numbers', l.numberFormat, numberOptions, (v) => {
          save({ locale: { numberFormat: v as typeof l.numberFormat } }, 'numberFormat');
        })}
      </SettingsGroup>
      {error ? <ErrorNote error={error} /> : null}
    </SettingsPage>
  );
}

/** Settings > Branding: logo, accent and the colours charts draw with. */
export function BrandingSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save: saveKeyed, error } = useSettingsSave();
  const save = (change: WorkspaceSettingsChange): void => {
    saveKeyed(change, 'branding');
  };
  const off = !can('manageMetadata');
  const br = settings.branding;
  const [accent, setAccent] = useState(br.accent ?? '');
  const accentWeak = isHex(accent) ? weakContrast(accent) : [];
  const modes = resolvePalette(br.palette, br.accent);
  const [pinLabel, setPinLabel] = useState('');
  const [pinColour, setPinColour] = useState('#2563eb');
  return (
    <SettingsPage
      crumb="Settings › Workspace"
      title="Branding"
      lede="The logo shows in the sidebar and on documents. The accent colours buttons and focus rings; report colours are what charts draw with."
    >
      <SettingsGroup title="Logo and accent">
        <div className="px-[18px] py-3.5">
          <Logo disabled={off} />
        </div>
        <div className="px-[18px] py-3.5">
          <FormField
            label="Accent colour"
            hint={
              accentWeak.length > 0
                ? `Low contrast on ${accentWeak.join(' and ')} cards`
                : 'Text on it is black or white, whichever reads better'
            }
          >
            {(p) => (
              <div className="flex max-w-md items-center gap-2">
                <input
                  type="color"
                  aria-label="Pick the accent colour"
                  disabled={off}
                  value={isHex(accent) ? accent : '#1b252f'}
                  onChange={(e) => {
                    setAccent(e.target.value);
                  }}
                  onBlur={() => {
                    if (isHex(accent) && accent !== br.accent) save({ branding: { accent } });
                  }}
                  className="size-9 shrink-0 cursor-pointer rounded-control border border-rule bg-transparent p-0.5"
                />
                <Input
                  {...p}
                  value={accent}
                  disabled={off}
                  placeholder="#1b252f"
                  onChange={(e) => {
                    setAccent(e.target.value);
                  }}
                  onBlur={() => {
                    if (accent === '' && br.accent !== undefined) save({ branding: { accent: '' } });
                    else if (isHex(accent) && accent !== br.accent) save({ branding: { accent } });
                  }}
                />
                {isHex(accent) ? (
                  <span
                    className="shrink-0 rounded-control px-3 py-1.5 text-sm font-medium"
                    style={{ background: accent, color: inkOn(accent) }}
                  >
                    Button
                  </span>
                ) : null}
              </div>
            )}
          </FormField>
        </div>
      </SettingsGroup>
      <div className="flex max-w-[880px] flex-col gap-3">
        <h3 className="text-[15px] font-semibold">Report colours</h3>
        <p className="text-[13.5px] text-ink-muted">
          Each preset shows its colours. Change any of the eight under the presets to make them yours.
        </p>
        <ul aria-label="Colour presets" className="grid max-w-[880px] gap-2 sm:grid-cols-2">
          {PRESETS.map((pr) => {
            const swatch = presetModes(pr.id, br.accent).light.series;
            const chosen = (br.palette.preset ?? 'epochweave') === pr.id;
            return (
              <li key={pr.id}>
                <button
                  type="button"
                  disabled={off}
                  aria-pressed={chosen}
                  onClick={() => {
                    save({ branding: { palette: { preset: pr.id } } });
                  }}
                  className={`flex w-full flex-col gap-2 rounded-card border p-3 text-left transition-colors ${chosen ? 'border-ink bg-ink/[0.03]' : 'border-rule hover:border-ink/30'}`}
                >
                  <span className="flex gap-1" aria-hidden>
                    {swatch.map((c, i) => (
                      <span key={i} className="h-5 flex-1 rounded-[3px]" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="text-sm font-medium">{pr.label}</span>
                  <span className="text-xs text-ink-muted">{pr.description}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <SeriesColours
          disabled={off}
          series={modes.light.series}
          custom={br.palette.series}
          onSave={(series) => {
            save({ branding: { palette: { ...br.palette, ...(series ? { series } : { series: undefined }) } } });
          }}
        />
      </div>
      <div className="flex max-w-[880px] flex-col gap-3">
        <h3 className="text-[15px] font-semibold">Pinned colours</h3>
        <p className="max-w-prose text-sm text-ink-muted">
          A value that should look the same in every chart, such as a region or a product line. Choices with their own colour (statuses)
          keep it.
        </p>
        <ul aria-label="Pinned colours" className="flex max-w-2xl flex-col gap-1">
          {Object.entries(br.pins).map(([label, colour]) => (
            <li key={label} className="flex items-center gap-2 text-sm">
              <span className="size-3.5 rounded-[3px]" style={{ background: colour }} aria-hidden />
              <span className="flex-1">{label}</span>
              {off ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    const pins = { ...br.pins };
                    Reflect.deleteProperty(pins, label);
                    save({ branding: { pins } });
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
        {off ? null : (
          <div className="flex max-w-md items-end gap-2">
            <FormField label="Value" className="flex-1">
              {(p) => (
                <Input
                  {...p}
                  value={pinLabel}
                  placeholder="Coast"
                  onChange={(e) => {
                    setPinLabel(e.target.value);
                  }}
                />
              )}
            </FormField>
            <input
              type="color"
              aria-label="Its colour"
              value={pinColour}
              onChange={(e) => {
                setPinColour(e.target.value);
              }}
              className="size-9 shrink-0 cursor-pointer rounded-control border border-rule bg-transparent p-0.5"
            />
            <Button
              variant="outline"
              disabled={pinLabel.trim() === ''}
              onClick={() => {
                save({ branding: { pins: { ...br.pins, [pinLabel.trim()]: pinColour } } });
                setPinLabel('');
              }}
            >
              Pin colour
            </Button>
          </div>
        )}
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </SettingsPage>
  );
}

/** The eight series colours, each one changeable; changed ones replace the preset's. */
export function SeriesColours({
  series,
  custom,
  onSave,
  disabled,
}: {
  series: readonly string[];
  custom: readonly string[] | undefined;
  onSave: (series: string[] | undefined) => void;
  disabled: boolean;
}): ReactElement {
  const [draft, setDraft] = useState<string[]>([...series]);
  // A new preset brings new colours: start the draft again from them.
  const [shown, setShown] = useState(series.join());
  if (shown !== series.join()) {
    setShown(series.join());
    setDraft([...series]);
  }
  // Only colours someone chose are checked: the presets are made to be seen.
  const changed = custom !== undefined && custom.length > 0;
  const weak = draft.map((c) => (changed || draft.join() !== series.join() ? weakContrast(c) : []));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Series colours">
        {draft.map((c, i) => (
          <input
            key={i}
            type="color"
            aria-label={`Series ${String(i + 1)} colour`}
            disabled={disabled}
            value={c}
            onChange={(e) => {
              const next = [...draft];
              next[i] = e.target.value;
              setDraft(next);
            }}
            onBlur={() => {
              if (draft.join() !== series.join()) onSave(draft);
            }}
            className={`size-8 cursor-pointer rounded-control border bg-transparent p-0.5 ${weak[i]?.length ? 'border-attention' : 'border-rule'}`}
          />
        ))}
        {custom && custom.length > 0 && !disabled ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              onSave(undefined);
            }}
          >
            Use the preset’s colours
          </Button>
        ) : null}
      </div>
      {weak.some((w) => w.length > 0) ? (
        <p className="text-xs text-attention">
          Outlined colours have less than 3:1 contrast with the {weak.some((w) => w.includes('light')) ? 'light' : 'dark'} card and may be
          hard to see. Lowest: {Math.min(...draft.map((c) => Math.min(contrast(c, '#ffffff'), contrast(c, '#1a2230')))).toFixed(1)}:1.
        </p>
      ) : null}
    </div>
  );
}

/** The workspace logo: PNG, JPEG or WebP up to 256 KB. */
function Logo({ disabled }: { disabled: boolean }): ReactElement {
  const logo = useRead<{ logo: string | null }>('workspace.logo');
  const set = useWrite<{ logo: string | null }>('workspace.setLogo');
  const toast = useToast();
  const [problem, setProblem] = useState<string>();
  const upload = (file: File): void => {
    setProblem(undefined);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProblem('Use a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > 262_144) {
      setProblem('The logo must be 256 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      set.mutate(
        { logo: typeof reader.result === 'string' ? reader.result : '' },
        {
          onSuccess: () => {
            toast({ tone: 'settled', message: 'Logo saved' });
          },
        },
      );
    };
    reader.readAsDataURL(file);
  };
  const src = logo.data?.logo ?? null;
  return (
    <div className="flex items-center gap-4">
      <div className="flex size-16 items-center justify-center overflow-hidden rounded-card border border-rule bg-sunken">
        {src ? (
          <img src={src} alt="Workspace logo" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-xs text-ink-muted">No logo</span>
        )}
      </div>
      {disabled ? null : (
        <div className="flex flex-col gap-1">
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild>
              <label>
                {src ? 'Replace logo' : 'Upload logo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </Button>
            {src ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  set.mutate({ logo: null });
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-ink-muted">PNG, JPEG or WebP, up to 256 KB</p>
        </div>
      )}
      {problem ? <p className="text-sm text-refused">{problem}</p> : null}
      {set.error ? <ErrorNote error={set.error} /> : null}
    </div>
  );
}
