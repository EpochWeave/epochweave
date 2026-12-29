import { BoxSkeleton, Button, Loading, Mark, cn, displayFormats, useToast } from '@ew/ui/components';
import { compareVersions, missingNeeds, type InterfaceManifest, type InterfaceState, type InterfaceUse } from '@ew/shared/contracts';
import { SlidersHorizontal } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { todayIn } from '../../shared/format/periods';
import { displayValue, type RecordJson } from '../../shared/format/values';
import { keyFromLabel } from '../../shared/metadata/changes';
import { recordTitle } from '../../shared/metadata/record-title';
import { ErrorNote } from '../../shared/ui/page';
import { accentVars, useColourMode } from '../../shared/workspace/appearance';
import { useQuietCommand, useRead, useRefresh, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { firstGuess, moveTo, sameUse, recordFor, rowsFor, type Draft } from './domain/matching';
import { InterfaceFrame } from './frame';
import type { Offer } from './gallery';
import { CustomisePanel, MatchPanel } from './panels';

/** Setting up an interface that no screen uses yet: guessed first, then checked and saved by a person. */
export function NewInterface(): ReactElement {
  const { interface: key = '' } = useParams();
  const { meta } = useWorkspace();
  const offers = useRead<readonly Offer[]>('interfaces.available');
  const m = offers.data?.find((o) => o.manifest.key === key)?.manifest;
  const draft = useMemo(() => (m ? firstGuess(meta, m) : undefined), [meta, m]);
  if (offers.data && !m) return <ErrorNote error={new Error(`No interface "${key}" is published.`)} />;
  if (!m || !draft) return <Waiting error={offers.error} />;
  return <Shown key={key} manifest={m} start={draft} startName={m.name} />;
}

/** A saved screen that an interface draws. */
export function InterfacePage({ id, name, saved }: { id: string; name: string; saved: InterfaceUse }): ReactElement {
  const m = useRead<InterfaceManifest>('interfaces.get', { key: saved.key, version: saved.version });
  if (!m.data) return <Waiting error={m.error} />;
  return <Shown key={`${id}@${saved.version}`} id={id} manifest={m.data} start={saved} startName={name} />;
}

function Waiting({ error }: { error: unknown }): ReactElement {
  if (error) return <ErrorNote error={error} />;
  return (
    <Loading className="flex min-h-0 flex-1 flex-col">
      <div className="h-14 shrink-0 bg-night" />
      <BoxSkeleton className="m-6 flex-1 rounded-2xl" />
    </Loading>
  );
}

function Shown({
  id,
  manifest: started,
  start,
  startName,
}: {
  id?: string;
  manifest: InterfaceManifest;
  start: Draft;
  startName: string;
}): ReactElement {
  const { id: ws, meta, settings, can } = useWorkspace();
  const mode = useColourMode();
  const navigate = useNavigate();
  const toast = useToast();
  const command = useQuietCommand();
  const refresh = useRefresh();
  const mayChange = can('manageViews');
  const save = useWrite<{ id: string; props: unknown; expectedVersion: number }>('screens.save');
  const [m, setManifest] = useState(started);
  const [draft, setDraft] = useState(start);
  const [name, setName] = useState(startName);
  const [panel, setPanel] = useState<'match' | 'customise' | undefined>(id === undefined ? 'match' : undefined);
  const [at, setAt] = useState<string>();

  const offers = useRead<readonly Offer[]>('interfaces.available', {}, { enabled: mayChange });
  const latest = offers.data?.find((o) => o.manifest.key === m.key)?.manifest;
  const newer = latest && compareVersions(latest.version, m.version) > 0 ? latest : undefined;
  const list = useRead<{ records: RecordJson[] }>(
    'records.list',
    { object: draft.object, limit: 500 },
    { enabled: draft.object !== undefined },
  );
  const records = useMemo(() => list.data?.records ?? [], [list.data]);
  const missing = draft.object === undefined ? Object.keys(m.needs) : missingNeeds(m, draft);
  const changed = id === undefined || name !== startName || !sameUse(draft, start);

  const state = useMemo<InterfaceState>(() => {
    const field = (k: string) => meta.field(draft.object ?? '', draft.fields[k]?.field ?? '')?.props;
    const { accent } = settings.branding;
    return {
      client: settings.name,
      rows: rowsFor(meta, m, draft, records),
      options: draft.options,
      fitted: Object.keys(draft.fields),
      choices: Object.fromEntries(
        Object.entries(m.needs).flatMap(([k, n]) => (n.type === 'choice' ? [[k, (field(k)?.options ?? []).map((o) => o.label)]] : [])),
      ),
      currency:
        Object.keys(m.needs)
          .map((k) => field(k)?.currency)
          .find((c) => c !== undefined) ?? settings.locale.baseCurrency,
      formats: displayFormats(),
      today: todayIn(settings.locale.timeZone),
      theme: { dark: mode === 'dark', vars: accent ? accentVars(accent, mode) : {} },
      fitting: { on: panel === 'match', ...(at !== undefined ? { at } : {}) },
    };
  }, [meta, m, draft, records, settings, mode, panel, at]);

  const pick = useCallback((need: string) => {
    setPanel('match');
    setAt(need);
  }, []);
  const send = useCallback(
    async (values: Readonly<Record<string, string>>) => {
      if (changed) throw new Error('Save this page first; then people can send from it.');
      const shown = new Map(records.map((r) => [r.id, recordTitle(meta, r)]));
      await command('records.create', recordFor(meta, m, draft, values, shown));
      refresh();
    },
    [changed, records, meta, command, m, draft, refresh],
  );
  const sample = (key: string): string => {
    const f = draft.object !== undefined ? meta.field(draft.object, key)?.props : undefined;
    if (!f) return '';
    const said = records.map((r) => displayValue(f, r.values[key], { timeZone: settings.locale.timeZone }));
    return [...new Set(said.filter(Boolean))].slice(0, 3).join(', ');
  };
  const keep = (): void => {
    const screen = id ?? `screen:custom.${keyFromLabel(name) || 'page'}${String(meta.version)}`;
    save.mutate(
      { id: screen, expectedVersion: meta.version, props: { name, elements: [], interface: draft } },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: id === undefined ? `${name} is saved and in the sidebar` : `${name} is saved` });
          setPanel(undefined);
          setAt(undefined);
          if (id === undefined) void navigate(`/w/${ws}/s/${screen.slice('screen:'.length)}`, { replace: true });
        },
      },
    );
  };
  const tab = (p?: 'match' | 'customise'): string =>
    cn('text-night-ink hover:bg-night-raised hover:text-white', p !== undefined && panel === p && 'bg-night-raised text-white');

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-night px-4 py-2 text-night-ink sm:px-5">
        <Mark className="size-[26px]" label="" />
        <h1 className="truncate font-semibold text-white">{name}</h1>
        <span className="flex-1" />
        {mayChange ? (
          <div className="flex flex-wrap items-center gap-1 max-sm:order-last max-sm:w-full">
            {newer ? (
              <Button
                variant="ghost"
                className="text-night-accent hover:bg-night-raised hover:text-white"
                onClick={() => {
                  const next = moveTo(draft, newer);
                  setManifest(newer);
                  setDraft(next);
                  setPanel(missingNeeds(newer, next).length > 0 ? 'match' : 'customise');
                }}
              >
                Try version {newer.version}
              </Button>
            ) : m.version !== started.version ? (
              <Button
                variant="ghost"
                className={tab()}
                onClick={() => {
                  setManifest(started);
                  setDraft(start);
                }}
              >
                Stay on {started.version}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              aria-pressed={panel === 'match'}
              className={tab('match')}
              onClick={() => {
                setPanel(panel === 'match' ? undefined : 'match');
                setAt(undefined);
              }}
            >
              Match fields{missing.length > 0 ? ` (${String(missing.length)} missing)` : ''}
            </Button>
            <Button
              variant="ghost"
              aria-pressed={panel === 'customise'}
              className={tab('customise')}
              onClick={() => {
                setPanel(panel === 'customise' ? undefined : 'customise');
              }}
            >
              <SlidersHorizontal aria-hidden />
              Customise
            </Button>
            {changed ? (
              <Button disabled={missing.length > 0 || name.trim() === '' || save.isPending} onClick={keep}>
                Save
              </Button>
            ) : null}
          </div>
        ) : null}
        <Link
          to={id === undefined ? `/w/${ws}/builder/~/interfaces` : `/w/${ws}`}
          className="shrink-0 font-semibold text-night-accent hover:underline"
        >
          Back to the app
        </Link>
      </header>
      {save.error ? <ErrorNote error={save.error} /> : null}
      {list.error ? <ErrorNote error={list.error} /> : null}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-h-0 min-w-0 flex-1">
          {missing.length > 0 ? (
            <div className="m-auto max-w-xl p-8">
              <h2 className="text-3xl font-semibold tracking-tight text-balance">
                {m.name} needs {missing.length === 1 ? 'one more field' : `${String(missing.length)} more fields`}
              </h2>
              <p className="mt-3 text-ink-muted">It can be saved once each is matched to a field you have. It never adds fields itself.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {missing.map((k) => (
                  <Button
                    key={k}
                    variant="outline"
                    onClick={() => {
                      pick(k);
                    }}
                  >
                    {m.needs[k]?.label}
                  </Button>
                ))}
              </div>
            </div>
          ) : list.isPending ? (
            <Loading className="flex flex-1">
              <BoxSkeleton className="m-6 flex-1 rounded-2xl" />
            </Loading>
          ) : (
            <InterfaceFrame key={m.version} name={name} at={{ key: m.key, version: m.version }} state={state} onPick={pick} onSend={send} />
          )}
        </main>
        {panel === 'match' ? (
          <MatchPanel
            manifest={m}
            draft={draft}
            at={at}
            sample={sample}
            onAt={setAt}
            onChange={setDraft}
            onClose={() => {
              setPanel(undefined);
            }}
          />
        ) : panel === 'customise' ? (
          <CustomisePanel
            manifest={m}
            name={name}
            draft={draft}
            onName={setName}
            onChange={setDraft}
            onClose={() => {
              setPanel(undefined);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
