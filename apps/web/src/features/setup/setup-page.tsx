import { Button, FormField, Input, OptionSelect, cn, Mark, BoxSkeleton, TextSkeleton } from '@ew/ui/components';
import type { WorkspaceSettingsChange } from '@ew/shared/contracts';
import { ArrowLeft, Bot, Check, Lock, Package, Plus, X } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { SetupLoading } from '../../shared/ui/page-loading';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { COUNTRIES, COUNTRY_DEFAULTS, countryName, currencyCodes, currencyName, timeZones } from '../../shared/format/countries';
import { Assistant } from './build-with-ai';
import { Catalog } from './catalog';
import { dateOptions, numberOptions, timeOptions, weekOptions } from '../../shared/format/format-options';
import { useOnboardingSeen, type SetupStatus } from '../start';
import { Logo } from '../settings';

/** The onboarding steps (spec workspace-start section 2). The fourth opens the assistant or the catalog. */
const STEPS = ['business', 'place', 'money', 'work'] as const;
type Step = (typeof STEPS)[number] | 'assistant' | 'modules';
const isStep = (v: string | null): v is Step => v !== null && ([...STEPS, 'assistant', 'modules'] as string[]).includes(v);

/**
 * Setting up a workspace: name and logo, where it works, its money, then what it does, by the
 * assistant or from the catalog. Every step can be skipped; owners only.
 */
export function Setup(): ReactElement {
  const { id } = useWorkspace();
  useOnboardingSeen(id);
  const status = useRead<SetupStatus>('setup.status');
  const [params, setParams] = useSearchParams();
  const asked = params.get('step');
  const step: Step = isStep(asked) ? asked : 'business';
  const go = (s: Step): void => {
    setParams({ step: s });
  };
  if (status.isLoading) return <SetupLoading />;
  if (status.data?.owner !== true) return <Navigate to={`/w/${id}`} replace />;
  if (step === 'assistant')
    return (
      <Assistant
        onBack={() => {
          go('work');
        }}
      />
    );
  if (step === 'modules')
    return (
      <Catalog
        onBack={() => {
          go('work');
        }}
      />
    );
  return (
    <SetupFrame step={step} status={status.data}>
      {step === 'business' ? (
        <Business
          onNext={() => {
            go('place');
          }}
        />
      ) : null}
      {step === 'place' ? (
        <Place
          onBack={() => {
            go('business');
          }}
          onNext={() => {
            go('money');
          }}
        />
      ) : null}
      {step === 'money' ? (
        <Money
          baseLocked={status.data.baseLocked}
          onBack={() => {
            go('place');
          }}
          onNext={() => {
            go('work');
          }}
        />
      ) : null}
      {step === 'work' ? (
        <Work
          onBack={() => {
            go('money');
          }}
          onPick={go}
        />
      ) : null}
    </SetupFrame>
  );
}

/** The top bar every setup screen shares: whose setup it is and a way out. */
export function SetupBar({ subtitle, children }: { subtitle?: string; children?: ReactNode }): ReactElement {
  const { id, settings } = useWorkspace();
  const asked = useRead<{ logo: string | null }>('workspace.logo');
  const logo = asked.data?.logo ?? null;
  return (
    <header className="flex flex-wrap items-center gap-3.5 px-5 py-3 md:px-7">
      <span className="grid size-10 place-items-center rounded-[11px] bg-night">
        {asked.isLoading ? (
          <BoxSkeleton className="size-7 rounded-[6px] bg-white/15" />
        ) : logo ? (
          <img src={logo} alt="" className="size-7 rounded-[6px] object-contain" />
        ) : (
          <Mark className="w-7 text-night-ink" />
        )}
      </span>
      <span className="flex flex-col">
        <span className="font-semibold text-ink">Setting up {settings.name}</span>
        {subtitle !== undefined ? <span className="text-[12.5px] text-ink-muted">{subtitle}</span> : null}
      </span>
      <span className="flex-1" />
      {children}
      <Link to={`/w/${id}`} className="font-medium text-ink-muted hover:text-ink">
        Skip setup, go to the workspace
      </Link>
    </header>
  );
}

function SetupFrame({ step, status, children }: { step: (typeof STEPS)[number]; status: SetupStatus; children: ReactNode }): ReactElement {
  const { settings } = useWorkspace();
  const l = settings.locale;
  const current = STEPS.indexOf(step);
  const done: Record<(typeof STEPS)[number], boolean> = {
    business: true,
    place: status.confirmed.includes('place'),
    money: status.confirmed.includes('money'),
    work: status.confirmed.includes('work'),
  };
  const notes: Record<(typeof STEPS)[number], string> = {
    business: settings.name,
    place: [l.country !== undefined ? countryName(l.country) : undefined, l.timeZone].filter(Boolean).join(', '),
    money: [l.baseCurrency, ...l.currencies.filter((c) => c !== l.baseCurrency)].join(', '),
    work: 'Done',
  };
  const labels: Record<(typeof STEPS)[number], string> = {
    business: 'Your business',
    place: 'Where you work',
    money: 'Money',
    work: 'What you do',
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-ground">
      <SetupBar />
      <div className="mx-auto flex w-full max-w-[1240px] flex-1 flex-wrap items-start gap-10 px-5 pb-7 pt-3 md:px-7">
        <aside aria-label="Setup steps" className="flex flex-[0_1_15rem] flex-col gap-4 pt-2">
          <ol>
            {STEPS.map((s, i) => {
              const isNow = i === current;
              const past = i < current || (done[s] && !isNow);
              return (
                <li key={s} aria-current={isNow ? 'step' : undefined} className="grid grid-cols-[28px_1fr] gap-3">
                  <span className="flex flex-col items-center gap-1">
                    {past ? (
                      <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-ink">
                        <Check aria-hidden className="size-3.5" strokeWidth={2.4} />
                      </span>
                    ) : isNow ? (
                      <span className="size-7 rounded-full border-[6px] border-primary bg-paper" />
                    ) : (
                      <span className="size-7 rounded-full border-[1.5px] border-rule-strong bg-paper" />
                    )}
                    {i < STEPS.length - 1 ? <span className={cn('min-h-[18px] w-0.5 flex-1', past ? 'bg-primary' : 'bg-rule')} /> : null}
                  </span>
                  <span className="pb-4 pt-1">
                    <span className={cn('block', isNow ? 'font-semibold text-ink' : past ? 'font-medium text-ink' : 'text-ink-muted')}>
                      {labels[s]}
                    </span>
                    {isNow ? (
                      <span className="block text-[12.5px] text-ink-muted">
                        Step {i + 1} of {STEPS.length}
                      </span>
                    ) : past && notes[s] !== '' ? (
                      <span className="block text-[12.5px] text-ink-muted">{notes[s]}</span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="max-w-56 text-[13px] leading-relaxed text-ink-muted">
            Every step can be skipped. What you leave stays on a short checklist, and Settings changes all of it later.
          </p>
        </aside>
        <section className="flex min-w-0 flex-[999_1_35rem] flex-col">{children}</section>
      </div>
    </div>
  );
}

/** A step's card: title, body, an optional preview beside it, and Back / Skip / Continue. */
function StepCard({
  title,
  lead,
  children,
  preview,
  onBack,
  onSkip,
  onNext,
  next = 'Continue',
  busy,
  error,
}: {
  title: string;
  lead: string;
  children: ReactNode;
  preview?: ReactNode;
  onBack?: () => void;
  onSkip?: () => void;
  onNext: () => void;
  next?: string;
  busy?: boolean;
  error?: unknown;
}): ReactElement {
  return (
    <div className="flex flex-col rounded-2xl bg-paper shadow-sheet">
      <div className="flex flex-wrap gap-9 px-6 pb-7 pt-8 md:px-10 md:pt-9">
        <div className="flex min-w-0 flex-[3_1_24rem] flex-col gap-5">
          <div className="flex flex-col gap-2">
            <h1 className="text-[28px] font-semibold tracking-tight text-ink">{title}</h1>
            <p className="max-w-[34rem] leading-relaxed text-ink-muted">{lead}</p>
          </div>
          {children}
          {error ? <ErrorNote error={error} /> : null}
        </div>
        {preview}
      </div>
      <footer className="flex flex-wrap items-center gap-2.5 border-t border-rule px-6 py-4 md:px-10">
        {onBack ? (
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft aria-hidden />
            Back
          </Button>
        ) : null}
        <span className="flex-1" />
        {onSkip ? (
          <Button variant="ghost" onClick={onSkip}>
            Skip this step
          </Button>
        ) : null}
        <Button disabled={busy === true} onClick={onNext}>
          {busy === true ? 'Saving' : next}
        </Button>
      </footer>
    </div>
  );
}

function Preview({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <aside aria-label={title} className="flex min-w-0 flex-[2_1_17rem] flex-col gap-3.5 self-start rounded-[14px] bg-ground p-5">
      <span className="text-[13px] font-semibold text-ink-muted">{title}</span>
      {children}
    </aside>
  );
}

/** Save settings, then confirm the onboarding step (when given), then move on. */
function useStepSave(): {
  run: (change: WorkspaceSettingsChange | undefined, step: 'place' | 'money' | undefined, then: () => void) => void;
  busy: boolean;
  error: unknown;
} {
  const update = useWrite<WorkspaceSettingsChange>('workspace.update');
  const confirm = useWrite<{ step: 'place' | 'money' | 'work' }>('setup.confirm');
  const run = (change: WorkspaceSettingsChange | undefined, step: 'place' | 'money' | undefined, then: () => void): void => {
    const after = (): void => {
      if (step === undefined) then();
      else confirm.mutate({ step }, { onSuccess: then });
    };
    if (change === undefined) after();
    else update.mutate(change, { onSuccess: after });
  };
  return { run, busy: update.isPending || confirm.isPending, error: update.error ?? confirm.error };
}

function Business({ onNext }: { onNext: () => void }): ReactElement {
  const { settings } = useWorkspace();
  const [name, setName] = useState(settings.name);
  const save = useStepSave();
  return (
    <StepCard
      title="What is your business called?"
      lead="The name shows in the sidebar and on everything you send. The logo is optional."
      busy={save.busy}
      error={save.error}
      onNext={() => {
        const trimmed = name.trim();
        save.run(trimmed !== '' && trimmed !== settings.name ? { name: trimmed } : undefined, undefined, onNext);
      }}
    >
      <FormField label="Business name">
        {(p) => (
          <Input
            {...p}
            className="max-w-[26rem]"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        )}
      </FormField>
      <div className="flex flex-col gap-2">
        <span className="font-semibold text-ink">Logo</span>
        <Logo disabled={false} />
      </div>
    </StepCard>
  );
}

const zoneLabel = (z: string): string => z.replace(/_/g, ' ').replace('/', ' / ');

function SuggestionRow({
  label,
  note,
  value,
  options,
  onChange,
}: {
  label: string;
  note: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (v: string) => void;
}): ReactElement {
  return (
    <div className="grid items-center gap-x-6 gap-y-2 border-t border-rule py-3.5 sm:grid-cols-[minmax(0,1fr)_14rem]">
      <span className="min-w-0">
        <span className="block font-medium text-ink">{label}</span>
        <span className="block text-[12.5px] text-ink-muted">{note}</span>
      </span>
      <OptionSelect aria-label={label} value={value} onValueChange={onChange} options={[...options]} />
    </div>
  );
}

function Place({ onBack, onNext }: { onBack: () => void; onNext: () => void }): ReactElement {
  const { settings } = useWorkspace();
  const l = settings.locale;
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [country, setCountry] = useState(l.country ?? '');
  const [zone, setZone] = useState(l.timeZone);
  const [week, setWeek] = useState<string>(l.weekStart);
  const [date, setDate] = useState<string>(l.dateFormat);
  const [num, setNum] = useState<string>(l.numberFormat);
  const [time, setTime] = useState<string>(l.timeFormat);
  const save = useStepSave();
  const pickCountry = (c: string): void => {
    setCountry(c);
    const d = COUNTRY_DEFAULTS[c];
    if (!d) return;
    setZone(d.timeZone);
    setWeek(d.weekStart);
    setDate(d.dateFormat);
    setNum(d.numberFormat);
    setTime(d.timeFormat);
  };
  const today = new Date();
  const sample = (fmt: string, d: Date): string => {
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = String(d.getFullYear());
    if (fmt === 'MM/DD/YYYY') return `${mm}/${dd}/${yyyy}`;
    if (fmt === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
    if (fmt === 'D MMM YYYY') return `${String(d.getDate())} ${d.toLocaleString('en', { month: 'short' })} ${yyyy}`;
    return `${dd}/${mm}/${yyyy}`;
  };
  const due = new Date(today.getTime() + 14 * 86_400_000);
  const clock = new Intl.DateTimeFormat('en-GB', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: time === '12h',
    timeZone: zone,
    timeZoneName: 'short',
  }).format(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 6)));
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const start = days.indexOf(week);
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const offset = (today.getDay() - start + 7) % 7;
    return new Date(today.getTime() + (i - offset) * 86_400_000);
  });
  const amount = num === '1.234,56' ? '1.234,56' : num === '1 234,56' ? '1 234,56' : num === "1'234.56" ? "1'234.56" : '1,234.56';
  return (
    <StepCard
      title="Where do you work?"
      lead="Your country fills in the clock, the calendar and how dates are written. Check each one; nothing is set until you continue."
      onBack={onBack}
      onSkip={onNext}
      busy={save.busy}
      error={save.error}
      onNext={() => {
        save.run(
          {
            locale: {
              ...(country !== '' ? { country } : {}),
              timeZone: zone,
              weekStart: week as typeof l.weekStart,
              dateFormat: date as typeof l.dateFormat,
              numberFormat: num as typeof l.numberFormat,
              timeFormat: time as typeof l.timeFormat,
            },
          },
          'place',
          onNext,
        );
      }}
      preview={
        <Preview title="How it will look">
          <div className="flex flex-col gap-2.5 rounded-[10px] border border-rule bg-paper px-4 py-3.5">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-ink">An invoice</span>
              <span className="text-[12.5px] text-ink-muted">Issued {sample(date, today)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[13px]">
              <span className="text-ink-muted">Due</span>
              <span>{sample(date, due)}, in 14 days</span>
            </div>
            <div className="flex justify-between gap-2 text-[13px]">
              <span className="text-ink-muted">Reminder sent</span>
              <span>{clock}</span>
            </div>
            <div className="flex justify-between gap-2 text-[13px]">
              <span className="text-ink-muted">Amount</span>
              <span className="ew-figures">{amount}</span>
            </div>
          </div>
          <div className="rounded-[10px] border border-rule bg-paper px-4 py-3.5">
            <div className="mb-2 text-[12.5px] text-ink-muted">This week</div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {weekDays.map((d) => (
                <span key={`h${d.toISOString()}`} className="text-ink-muted">
                  {d.toLocaleString('en', { weekday: 'short' })}
                </span>
              ))}
              {weekDays.map((d) => (
                <span
                  key={d.toISOString()}
                  className={cn(
                    'py-1.5',
                    d.toDateString() === today.toDateString() && 'rounded-[7px] bg-primary font-semibold text-primary-ink',
                  )}
                >
                  {d.getDate()}
                </span>
              ))}
            </div>
          </div>
          <p className="text-[12.5px] leading-relaxed text-ink-muted">Change the country and every value here updates before you decide.</p>
        </Preview>
      }
    >
      <FormField label="Country">
        {(p) => (
          <OptionSelect
            {...p}
            className="max-w-[26rem]"
            value={country}
            placeholder="Choose your country"
            onValueChange={pickCountry}
            options={COUNTRIES.map((c) => ({ value: c, label: countryName(c) }))}
          />
        )}
      </FormField>
      <div className="flex flex-col">
        <span className="pb-1.5 text-[13px] font-semibold text-ink-muted">
          {country !== '' ? `Suggested for ${countryName(country)}` : 'Your settings'}
        </span>
        <SuggestionRow
          label="Time zone"
          note={
            zone === browserZone
              ? 'Your browser is set to the same zone. Schedules run on this clock.'
              : 'Schedules and reminders run on this clock.'
          }
          value={zone}
          options={[...new Set([zone, browserZone, ...timeZones()])].map((z) => ({ value: z, label: zoneLabel(z) }))}
          onChange={setZone}
        />
        <SuggestionRow
          label="Week starts"
          note="Weekly reports and the calendar start on this day."
          value={week}
          options={weekOptions}
          onChange={setWeek}
        />
        <SuggestionRow
          label="Dates"
          note="Each person can pick their own in their profile."
          value={date}
          options={dateOptions}
          onChange={setDate}
        />
        <SuggestionRow label="Times" note="A 24-hour or 12-hour clock." value={time} options={timeOptions} onChange={setTime} />
        <SuggestionRow label="Numbers" note="Thousands and decimals." value={num} options={numberOptions} onChange={setNum} />
        <div className="border-t border-rule" />
      </div>
    </StepCard>
  );
}

function Money({ baseLocked, onBack, onNext }: { baseLocked: boolean; onBack: () => void; onNext: () => void }): ReactElement {
  const { settings } = useWorkspace();
  const l = settings.locale;
  const suggested = l.country !== undefined ? COUNTRY_DEFAULTS[l.country]?.currency : undefined;
  const [base, setBase] = useState(baseLocked ? l.baseCurrency : (suggested ?? l.baseCurrency));
  const [others, setOthers] = useState<string[]>(l.currencies.filter((c) => c !== l.baseCurrency));
  const [adding, setAdding] = useState(false);
  const save = useStepSave();
  const other = others[0];
  const history = useRead<{ from: string; to: string; day: string; rate: string }[]>(
    'rates.history',
    { from: other ?? base, to: base, limit: 1 },
    { enabled: other !== undefined && other !== base },
  );
  const rate = history.data?.[0];
  const codes = currencyCodes();
  return (
    <StepCard
      title="Which currency do you count in?"
      lead="Reports, totals and your books add up in the base currency. Amounts in other currencies are converted at each day’s rate."
      onBack={onBack}
      onSkip={onNext}
      busy={save.busy}
      error={save.error}
      onNext={() => {
        save.run(
          { locale: { ...(baseLocked ? {} : { baseCurrency: base }), currencies: others.filter((c) => c !== base) } },
          'money',
          onNext,
        );
      }}
      preview={
        <Preview title="How a foreign amount adds up">
          <div className="flex flex-col gap-3 rounded-[10px] border border-rule bg-paper px-4 py-3.5">
            {other !== undefined ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-ink-muted">Billed</span>
                  <span className="ew-figures text-xl font-semibold tracking-tight">{other} 1,000.00</span>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-t border-rule pt-2.5">
                  <span className="text-[13px] text-ink-muted">In your reports</span>
                  <span className="ew-figures text-xl font-semibold tracking-tight">
                    {rate
                      ? `${base} ${(1000 * Number(rate.rate)).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : base}
                  </span>
                </div>
                <div className="text-[12.5px] text-ink-muted">
                  {history.isLoading ? (
                    <TextSkeleton className="w-52" />
                  ) : rate ? (
                    `At ${rate.rate}, the rate for ${rate.day}.`
                  ) : (
                    'At the rate for the day of the invoice, once rates are fetched.'
                  )}
                </div>
              </>
            ) : (
              <span className="text-[13px] text-ink-muted">Add another currency to see how its amounts turn into {base}.</span>
            )}
          </div>
          <p className="text-[12.5px] leading-relaxed text-ink-muted">
            Rates are fetched every business day. You can type your own rate for any day.
          </p>
        </Preview>
      }
    >
      <FormField
        label="Base currency"
        hint={baseLocked ? undefined : suggested === base ? `Suggested because you work in ${countryName(l.country ?? '')}.` : undefined}
      >
        {(p) => (
          <OptionSelect
            {...p}
            className="max-w-[26rem]"
            disabled={baseLocked}
            value={base}
            onValueChange={setBase}
            options={codes.map((c) => ({ value: c, label: `${c}, ${currencyName(c)}` }))}
          />
        )}
      </FormField>
      <div
        role="note"
        className="grid max-w-[35rem] grid-cols-[20px_1fr] gap-3 rounded-xl border border-attention/30 bg-attention-soft px-4 py-3.5"
      >
        <Lock aria-hidden className="mt-px size-[18px] text-attention" />
        <span className="flex flex-col gap-1 text-ink">
          <b className="font-semibold">{baseLocked ? 'This one is locked' : 'This one locks'}</b>
          <span className="leading-relaxed">
            {baseLocked
              ? 'Amounts have already been converted into it, so the base currency can’t change any more.'
              : 'Once any amount has been converted into it, the base currency can’t change. Nothing has been converted yet, so you can still pick freely.'}
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        <span className="font-semibold text-ink">Other currencies you use</span>
        <div className="flex flex-wrap items-center gap-2">
          {others.map((c) => (
            <span key={c} className="inline-flex h-[34px] items-center gap-2 rounded-[9px] border border-rule bg-paper pl-3 pr-1.5">
              <b className="font-semibold">{c}</b>
              <span className="text-ink-muted">{currencyName(c)}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={`Remove ${c}`}
                onClick={() => {
                  setOthers(others.filter((x) => x !== c));
                }}
              >
                <X aria-hidden />
              </Button>
            </span>
          ))}
          {adding ? (
            <OptionSelect
              aria-label="Add a currency"
              className="w-64"
              value=""
              placeholder="Choose a currency"
              onValueChange={(c) => {
                if (c !== base && !others.includes(c)) setOthers([...others, c]);
                setAdding(false);
              }}
              options={codes.filter((c) => c !== base && !others.includes(c)).map((c) => ({ value: c, label: `${c}, ${currencyName(c)}` }))}
            />
          ) : (
            <Button
              variant="outline"
              className="border-dashed"
              onClick={() => {
                setAdding(true);
              }}
            >
              <Plus aria-hidden />
              Add a currency
            </Button>
          )}
        </div>
        <span className="text-[12.5px] text-ink-muted">Optional. You can add more whenever you start trading in one.</span>
      </div>
    </StepCard>
  );
}

function PathCard({
  chosen,
  icon,
  title,
  body,
  points,
  onPick,
}: {
  chosen: boolean;
  icon: ReactNode;
  title: string;
  body: string;
  points: readonly string[];
  onPick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      onClick={onPick}
      className={cn(
        'flex min-w-0 flex-[1_1_20rem] flex-col gap-4 rounded-2xl p-6 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        chosen ? 'border-2 border-primary-line bg-thread-soft' : 'border border-rule bg-paper hover:border-ink/40',
      )}
    >
      <span className="flex items-center gap-3">
        <span className={cn('grid size-11 place-items-center rounded-xl', chosen ? 'bg-night text-night-accent' : 'bg-ground text-ink')}>
          {icon}
        </span>
        <span className="flex-1" />
        <span
          aria-hidden
          className={cn('size-[22px] rounded-full', chosen ? 'border-[6px] border-primary' : 'border-[1.5px] border-rule-strong bg-paper')}
        />
      </span>
      <span className="flex flex-col gap-1.5">
        <span className="text-[19px] font-semibold tracking-tight text-ink">{title}</span>
        <span className="leading-relaxed text-ink-muted">{body}</span>
      </span>
      <span className="flex flex-col gap-2 border-t border-rule pt-3.5 text-[13.5px] text-ink">
        {points.map((pt) => (
          <span key={pt} className="grid grid-cols-[16px_1fr] gap-2.5">
            <Check aria-hidden className="mt-0.5 size-[15px] text-settled" strokeWidth={2.4} />
            <span>{pt}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

function Work({ onBack, onPick }: { onBack: () => void; onPick: (s: Step) => void }): ReactElement {
  const { settings, id } = useWorkspace();
  const ai = useRead<{ configured: boolean }>('ai.status');
  const [path, setPath] = useState<'assistant' | 'modules'>(ai.data?.configured === false ? 'modules' : 'assistant');
  const navigate = useNavigate();
  const noAi = ai.data?.configured === false;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-6 rounded-2xl bg-paper px-6 py-8 shadow-sheet md:px-9">
        <div className="flex flex-col gap-2">
          <h1 className="text-[28px] font-semibold tracking-tight text-ink">How do you want to set up {settings.name}?</h1>
          <p className="max-w-[40rem] leading-relaxed text-ink-muted">
            Pick one way to start. Nothing is added until you check it and say so.
          </p>
        </div>
        <div role="radiogroup" aria-label="How to set up" className="flex flex-wrap gap-4">
          <PathCard
            chosen={path === 'assistant'}
            icon={<Bot aria-hidden className="size-[22px]" strokeWidth={1.9} />}
            title="Describe it to the assistant"
            body="Tell it about your business in your own words. It asks a few questions, then drafts the records, fields, stages and rules that fit, and the modules that cover them."
            points={[
              'Best when you’re not sure which modules you need.',
              'You see every record and field it suggests, and can ask for changes.',
            ]}
            onPick={() => {
              setPath('assistant');
            }}
          />
          <PathCard
            chosen={path === 'modules'}
            icon={<Package aria-hidden className="size-[22px]" strokeWidth={1.9} />}
            title="Choose modules yourself"
            body="Browse the catalog and pick what you need. Each module shows the records, reports and workflows it adds before you add it."
            points={['Best when you already know what you need.', 'You can describe changes to the assistant later, from Build with AI.']}
            onPick={() => {
              setPath('modules');
            }}
          />
        </div>
        {noAi && path === 'assistant' ? (
          <p className="rounded-xl border border-attention/30 bg-attention-soft px-4 py-3 text-sm text-ink">
            The assistant needs an AI provider first.{' '}
            <Link className="font-medium underline" to={`/w/${id}/settings/ai`}>
              Set up AI
            </Link>{' '}
            or choose modules yourself.
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Back
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          onClick={() => {
            void navigate(`/w/${id}`);
          }}
        >
          Skip, I’ll set this up later
        </Button>
        <Button
          disabled={noAi && path === 'assistant'}
          onClick={() => {
            onPick(path);
          }}
        >
          Continue
        </Button>
      </div>
    </div>
  );
}
