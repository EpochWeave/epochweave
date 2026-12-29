import { OptionSelect, Switch, formatDateTime, formatMoney, TextSkeleton } from '@ew/ui/components';
import type { QuietKind, UserPreferences } from '@ew/shared/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactElement } from 'react';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { SettingRow, SettingsGroup } from '../../shared/ui/settings-rows';
import { AccountSecurity } from './profile-security';
import { dateOptions, numberOptions, timeOptions } from '../../shared/format/format-options';

const NOTICES: readonly { readonly kind: QuietKind; readonly label: string; readonly description: string }[] = [
  { kind: 'assigned', label: 'Records assigned to me', description: 'When someone gives you a record to work on' },
  { kind: 'moved', label: 'Stage changes on my records', description: 'When someone else moves a record you made or are assigned' },
  { kind: 'shared', label: 'Records shared with me', description: 'When someone lets you see or edit a record' },
  { kind: 'reminder', label: 'Reminders', description: 'In the morning, about dates on your records' },
  { kind: 'message', label: 'Messages from workflows', description: 'When a workflow notifies you' },
  { kind: 'runFailed', label: 'Workflows that failed', description: 'If you can change workflows' },
];

const WORKSPACE = 'workspace';
type Theme = UserPreferences['theme'];

/** A small window drawn in a theme's colours, so the choice shows what it does. */
function ThemePicture({ theme }: { theme: Theme }): ReactElement {
  const pane = (dark: boolean): ReactElement => (
    <span className={`flex flex-1 ${dark ? 'bg-[#0f141c]' : 'bg-[#f1f3f5]'}`}>
      <span className={`w-3.5 ${dark ? 'bg-[#0b1017]' : 'bg-[#151d2a]'}`} />
      <span className={`m-1.5 flex flex-1 flex-col gap-1.5 rounded-[5px] p-2 ${dark ? 'bg-[#1a2230]' : 'bg-white'}`}>
        <span className={`h-1.5 w-1/2 rounded-full ${dark ? 'bg-[#e8ecf1]/80' : 'bg-[#1b252f]/80'}`} />
        <span className={`h-1 w-4/5 rounded-full ${dark ? 'bg-[#e8ecf1]/25' : 'bg-[#1b252f]/25'}`} />
        <span className={`h-1 w-3/5 rounded-full ${dark ? 'bg-[#e8ecf1]/25' : 'bg-[#1b252f]/25'}`} />
        <span className="mt-auto h-3 w-2/5 rounded bg-[#fbbf24]" />
      </span>
    </span>
  );
  return (
    <span aria-hidden className="flex h-[86px] overflow-hidden rounded-[7px]">
      {theme === 'system' ? (
        <>
          {pane(false)}
          {pane(true)}
        </>
      ) : (
        pane(theme === 'dark')
      )}
    </span>
  );
}

/**
 * Your profile: who you are, and how the app looks to you in every workspace you belong to. Nobody
 * else's view changes.
 */
export function Profile(): ReactElement {
  const { prefs, settings } = useWorkspace();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const write = useWrite<Record<string, unknown>, UserPreferences>('me.setPreferences');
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
  const save = (key: string, change: Record<string, unknown>): void => {
    write.mutate(change, {
      onSuccess: () => {
        setSaved(key);
      },
    });
  };
  const user = me.data?.user;
  const name = user?.displayName ?? '';
  const initials = name
    .split(/\s+/)
    .map((w) => w.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const l = settings.locale;
  const pick = (
    key: 'dateFormat' | 'timeFormat' | 'numberFormat',
    label: string,
    options: { value: string; label: string }[],
    ws: string,
  ) => (
    <SettingRow label={label} saved={saved === key}>
      {(p) => (
        <OptionSelect
          {...p}
          value={prefs[key] ?? WORKSPACE}
          onValueChange={(v) => {
            save(key, { [key]: v === WORKSPACE ? null : v });
          }}
          options={[{ value: WORKSPACE, label: `Workspace format: ${options.find((o) => o.value === ws)?.label ?? ws}` }, ...options]}
        />
      )}
    </SettingRow>
  );
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex flex-col gap-1.5 border-b border-hairline px-6 pt-2.5 pb-3">
        <nav aria-label="Breadcrumb" className="flex min-h-[26px] items-center gap-1.5 text-xs text-ink-muted">
          <span className="text-ink">Your profile</span>
        </nav>
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-night-raised text-sm font-semibold text-night-ink">
            {initials || '·'}
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{me.isLoading ? <TextSkeleton className="w-48" /> : name}</h1>
            <div className="truncate text-[13px] text-ink-muted">{me.isLoading ? <TextSkeleton className="w-40" /> : user?.email}</div>
          </div>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-8 px-6 pt-6 pb-16 md:px-10">
        <AccountSecurity />
        <section aria-labelledby="appearance" className="flex flex-col gap-3">
          <h2 id="appearance" className="text-[15px] font-semibold text-ink">
            Appearance
          </h2>
          <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ['system', 'Match my device'],
                ['light', 'Light'],
                ['dark', 'Dark'],
              ] as const
            ).map(([t, label]) => {
              const chosen = prefs.theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  onClick={() => {
                    save('theme', { theme: t });
                  }}
                  className={`rounded-xl border bg-surface p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${chosen ? 'border-primary-line ring-1 ring-ink' : 'border-rule hover:border-ink/40'}`}
                >
                  <ThemePicture theme={t} />
                  <span className="mt-2 block px-0.5 font-medium text-ink">{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        <SettingsGroup title="Formats">
          {pick('dateFormat', 'Dates', dateOptions, l.dateFormat)}
          {pick('timeFormat', 'Times', timeOptions, l.timeFormat)}
          {pick('numberFormat', 'Numbers', numberOptions, l.numberFormat)}
          <div className="grid gap-2 rounded-b-xl bg-ink/[0.02] px-[18px] py-3.5 sm:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] sm:gap-6">
            <span className="font-medium text-ink">Preview</span>
            <span className="text-[13px] text-ink-muted tabular-nums">
              {formatDateTime(new Date().toISOString(), l.timeZone)} · {formatMoney({ amount: '13480', currency: l.baseCurrency })}
            </span>
          </div>
        </SettingsGroup>
        <div id="notifications" className="scroll-mt-4">
          <SettingsGroup title="Notifications" description="Shown under the bell. Approvals always come, because work waits on them.">
            <SettingRow label="Email them to me too" description={`To ${user?.email ?? 'your email'}`} saved={saved === 'notifyByEmail'}>
              {(p) => (
                <Switch
                  {...p}
                  checked={prefs.notifyByEmail}
                  onCheckedChange={(v) => {
                    save('notifyByEmail', { notifyByEmail: v });
                  }}
                />
              )}
            </SettingRow>
            {NOTICES.map(({ kind, label, description }) => (
              <SettingRow key={kind} label={label} description={description} saved={saved === kind}>
                {(p) => (
                  <Switch
                    {...p}
                    checked={!prefs.quiet.includes(kind)}
                    onCheckedChange={(on) => {
                      save(kind, { quiet: on ? prefs.quiet.filter((k) => k !== kind) : [...prefs.quiet, kind] });
                    }}
                  />
                )}
              </SettingRow>
            ))}
          </SettingsGroup>
        </div>

        {write.error ? <ErrorNote error={write.error} /> : null}
      </div>
    </div>
  );
}
