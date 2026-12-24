import { Button, FormField, Input, OptionSelect, useToast } from '@ew/ui/components';
import { DATE_FORMATS, NUMBER_FORMATS, type WorkspaceSettingsChange } from '@ew/shared/contracts';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../app/ui';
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

/** Save part of the workspace settings and say so; the error names the field. */
function useSettingsSave(): { save: (change: WorkspaceSettingsChange) => void; error: unknown; pending: boolean } {
  const write = useWrite<WorkspaceSettingsChange, WorkspaceSettings>('workspace.update');
  const toast = useToast();
  return {
    save: (change) => {
      write.mutate(change, {
        onSuccess: () => {
          toast({ tone: 'settled', message: 'Saved' });
        },
      });
    },
    error: write.error,
    pending: write.isPending,
  };
}

/** A text setting saved when you leave it, if it changed. */
function TextSetting({
  label,
  value,
  onSave,
  disabled,
  type = 'text',
  placeholder,
}: {
  label: string;
  value: string | undefined;
  onSave: (v: string) => void;
  disabled: boolean;
  type?: string;
  placeholder?: string;
}): ReactElement {
  const [draft, setDraft] = useState(value ?? '');
  return (
    <FormField label={label}>
      {(p) => (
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
      )}
    </FormField>
  );
}

export function GeneralSettings(): ReactElement {
  return (
    <div className="flex flex-col gap-10">
      <BusinessSettings />
      <RegionalSettings />
      <BrandingSettings />
    </div>
  );
}

function BusinessSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save, error } = useSettingsSave();
  const off = !can('manageMetadata');
  const b = settings.business;
  const a = b.address ?? {};
  const address = (k: keyof typeof a) => (v: string) => {
    save({ business: { address: { ...a, [k]: v || undefined } } });
  };
  return (
    <Section title="Business">
      <p className="max-w-prose text-ink-muted">How the business is named and reached. Documents such as invoices print these details.</p>
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <TextSetting
          label="Workspace name"
          value={settings.name}
          disabled={off}
          onSave={(v) => {
            save({ name: v });
          }}
        />
        <TextSetting
          label="Legal name"
          value={b.legalName}
          disabled={off}
          onSave={(v) => {
            save({ business: { legalName: v } });
          }}
        />
        <TextSetting
          label="Trading name"
          value={b.tradingName}
          disabled={off}
          onSave={(v) => {
            save({ business: { tradingName: v } });
          }}
        />
        <TextSetting
          label="Email"
          type="email"
          value={b.email}
          disabled={off}
          onSave={(v) => {
            save({ business: { email: v } });
          }}
        />
        <TextSetting
          label="Phone"
          type="tel"
          value={b.phone}
          disabled={off}
          onSave={(v) => {
            save({ business: { phone: v } });
          }}
        />
        <TextSetting
          label="Website"
          type="url"
          placeholder="https://"
          value={b.website}
          disabled={off}
          onSave={(v) => {
            save({ business: { website: v } });
          }}
        />
        <TextSetting
          label="Tax number"
          value={b.taxNumber}
          disabled={off}
          onSave={(v) => {
            save({ business: { taxNumber: v } });
          }}
        />
        <TextSetting
          label="Registration number"
          value={b.registrationNumber}
          disabled={off}
          onSave={(v) => {
            save({ business: { registrationNumber: v } });
          }}
        />
        <TextSetting label="Address" value={a.line1} disabled={off} onSave={address('line1')} />
        <TextSetting label="Address, second line" value={a.line2} disabled={off} onSave={address('line2')} />
        <TextSetting label="City" value={a.city} disabled={off} onSave={address('city')} />
        <TextSetting label="County or region" value={a.region} disabled={off} onSave={address('region')} />
        <TextSetting label="Postal code" value={a.postalCode} disabled={off} onSave={address('postalCode')} />
        <FormField label="Country">
          {(p) => (
            <OptionSelect
              {...p}
              disabled={off}
              value={a.country ?? ''}
              onValueChange={(v) => {
                save({ business: { address: { ...a, country: v } } });
              }}
              options={COUNTRIES.map((c) => ({ value: c, label: countryName(c) }))}
            />
          )}
        </FormField>
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </Section>
  );
}

function RegionalSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save, error } = useSettingsSave();
  const off = !can('manageMetadata');
  const l = settings.locale;
  const [adding, setAdding] = useState('');
  const [month = '01', day = '01'] = l.fiscalYearStart.split('-');
  const select = (
    label: string,
    value: string,
    options: { value: string; label: string }[],
    onChange: (v: string) => void,
    hint?: string,
  ) => (
    <FormField label={label} {...(hint !== undefined ? { hint } : {})}>
      {(p) => <OptionSelect {...p} disabled={off} value={value} onValueChange={onChange} options={options} />}
    </FormField>
  );
  return (
    <Section title="Regional">
      <p className="max-w-prose text-ink-muted">
        The base currency is what the books and every report are kept in; amounts in other currencies are converted to it at the day’s rate.
        Formats are how dates and numbers look to everyone, unless someone chooses their own.
      </p>
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        {select(
          'Country',
          l.country ?? '',
          COUNTRIES.map((c) => ({ value: c, label: countryName(c) })),
          (v) => {
            save({ locale: { country: v } });
          },
        )}
        {select(
          'Time zone',
          l.timeZone,
          [...new Set([l.timeZone, ...zones()])].map((z) => ({ value: z, label: z.replace(/_/g, ' ') })),
          (v) => {
            save({ locale: { timeZone: v } });
          },
          'Scheduled workflows run by this clock',
        )}
        {select(
          'Base currency',
          l.baseCurrency,
          currencies().map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` })),
          (v) => {
            save({ locale: { baseCurrency: v } });
          },
          'Fixed once amounts have been converted to it',
        )}
        <FormField label="Other currencies in use">
          {(p) => (
            <div className="flex flex-col gap-2">
              <ul aria-label="Other currencies" className="flex flex-wrap gap-1.5">
                {l.currencies.length === 0 ? <li className="text-sm text-ink-muted">None yet</li> : null}
                {l.currencies.map((c) => (
                  <li key={c} className="flex items-center gap-1 rounded-control border border-rule py-0.5 pl-2 pr-1 text-sm">
                    {c}
                    {off ? null : (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Stop using ${c}`}
                        onClick={() => {
                          save({ locale: { currencies: l.currencies.filter((x) => x !== c) } });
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
                  value={adding}
                  placeholder="Add a currency"
                  onValueChange={(v) => {
                    setAdding('');
                    save({ locale: { currencies: [...l.currencies, v] } });
                  }}
                  options={currencies()
                    .filter((c) => c !== l.baseCurrency && !l.currencies.includes(c))
                    .map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` }))}
                />
              )}
            </div>
          )}
        </FormField>
        {select('Dates', l.dateFormat, dateOptions, (v) => {
          save({ locale: { dateFormat: v as typeof l.dateFormat } });
        })}
        {select('Times', l.timeFormat, timeOptions, (v) => {
          save({ locale: { timeFormat: v as typeof l.timeFormat } });
        })}
        {select('Numbers', l.numberFormat, numberOptions, (v) => {
          save({ locale: { numberFormat: v as typeof l.numberFormat } });
        })}
        {select('Weeks start on', l.weekStart, weekOptions, (v) => {
          save({ locale: { weekStart: v as typeof l.weekStart } });
        })}
        <FormField label="Fiscal year starts" hint="Day and month">
          {(p) => (
            <div className="flex gap-2">
              <OptionSelect
                {...p}
                disabled={off}
                value={month}
                onValueChange={(m) => {
                  save({ locale: { fiscalYearStart: `${m}-${day}` } });
                }}
                options={MONTH_NAMES.map((n, i) => ({ value: String(i + 1).padStart(2, '0'), label: n }))}
              />
              <OptionSelect
                aria-label="Day"
                disabled={off}
                value={day}
                onValueChange={(d) => {
                  save({ locale: { fiscalYearStart: `${month}-${d}` } });
                }}
                options={Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => ({
                  value: d,
                  label: String(Number(d)),
                }))}
                className="w-24"
              />
            </div>
          )}
        </FormField>
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </Section>
  );
}

function BrandingSettings(): ReactElement {
  const { settings, can } = useWorkspace();
  const { save, error } = useSettingsSave();
  const off = !can('manageMetadata');
  const br = settings.branding;
  const [accent, setAccent] = useState(br.accent ?? '');
  const accentWeak = isHex(accent) ? weakContrast(accent) : [];
  const modes = resolvePalette(br.palette, br.accent);
  const [pinLabel, setPinLabel] = useState('');
  const [pinColour, setPinColour] = useState('#2563eb');
  return (
    <Section title="Branding">
      <p className="max-w-prose text-ink-muted">
        The logo shows in the sidebar and on documents. The accent colours buttons and focus rings; report colours are what charts draw
        with.
      </p>
      <Logo disabled={off} />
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
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Report colours</h3>
        <ul aria-label="Colour presets" className="grid max-w-2xl gap-2 sm:grid-cols-2">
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
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Pinned colours</h3>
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
    </Section>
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
