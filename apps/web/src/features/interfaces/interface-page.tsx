import { BoxSkeleton, Button, Loading, Mark, cn, displayFormats, useToast } from '@ew/ui/components';
import {
  compareVersions,
  interfaceContent,
  keptFrom,
  missingNeeds,
  type InterfaceManifest,
  type InterfaceState,
  type InterfaceUse,
} from '@ew/shared/contracts';
import { SlidersHorizontal } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { todayIn } from '../../shared/format/periods';
import { filesOf } from '../../shared/format/files';
import { displayValue, type RecordJson } from '../../shared/format/values';
import { keyFromLabel } from '../../shared/metadata/changes';
import { recordTitle } from '../../shared/metadata/record-title';
import { ErrorNote } from '../../shared/ui/page';
import { accentVars, useColourMode } from '../../shared/workspace/appearance';
import { useQuietCommand, useRead, useRefresh, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { firstGuess, moveTo, sameUse, sourceFor, type Draft } from './domain/matching';
import { PublicPageButton } from '../public-pages';
import { Editor, type EditorTab } from './editor';
import { InterfaceFrame, type Sent } from './frame';
import type { Offer } from './gallery';
import { usePictures } from './pictures';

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
  const [tab, setTab] = useState<EditorTab | undefined>(id === undefined ? 'data' : undefined);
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
  const today = todayIn(settings.locale.timeZone);
  const timeZone = settings.locale.timeZone;
  const source = useMemo(() => sourceFor(meta, timeZone), [meta, timeZone]);
  const kept = useMemo(() => keptFrom(source, m, draft), [source, m, draft]);
  // Someone who may not read bookings still books: the platform refuses a time that is taken.
  const others = useRead<{ records: RecordJson[] }>(
    'records.list',
    { object: kept?.object, limit: 500, ...(kept?.day !== undefined ? { filter: [{ field: kept.day, op: 'gte', value: today }] } : {}) },
    { enabled: kept !== undefined, every: 60_000 },
  );
  const missing = draft.object === undefined ? Object.keys(m.needs) : missingNeeds(m, draft);
  const changed = id === undefined || name !== startName || !sameUse(draft, start);

  const state = useMemo<InterfaceState>(
    () => ({
      ...interfaceContent(source, m, draft, {
        client: settings.name,
        about: meta.object(draft.object ?? '')?.props,
        records,
        kept: others.data?.records ?? [],
        currency: settings.locale.baseCurrency,
        today,
      }),
      formats: displayFormats(),
      theme: { dark: mode === 'dark', vars: settings.branding.accent ? accentVars(settings.branding.accent, mode) : {} },
      fitting: { on: tab === 'data', ...(at !== undefined ? { at } : {}) },
    }),
    [source, meta, m, draft, records, others.data, settings, mode, tab, at, today],
  );

  const photoField = Object.entries(m.needs).find(([, n]) => n.type === 'photos')?.[0];
  const photoKey = draft.fields[photoField ?? '']?.field;
  const owners = useMemo(
    () => new Map(records.flatMap((r) => (photoKey === undefined ? [] : filesOf(r.values[photoKey]).map((f) => [f.id, r.id] as const)))),
    [records, photoKey],
  );
  const picture = usePictures(draft.object, owners);

  const pick = useCallback((need: string) => {
    setTab('data');
    setAt(need);
  }, []);
  const send = useCallback(
    async (sent: Sent) => {
      if (changed || id === undefined) throw new Error('Save this screen first; then people can send from it.');
      try {
        await command('interfaces.send', { screen: id, id: crypto.randomUUID(), ...sent });
      } finally {
        // When it was refused, what is shown here is likely old.
        refresh();
      }
    },
    [changed, id, command, refresh],
  );
  const one = records[0];
  const example = one && {
    id: one.id,
    name: recordTitle(meta, one),
    said: (key: string): string => {
      const f = meta.field(draft.object ?? '', key)?.props;
      if (f?.type === 'image' || f?.type === 'file') return `${String(filesOf(one.values[key]).length)} in all`;
      return f ? displayValue(f, one.values[key], { timeZone }) : '';
    },
  };
  const keep = (): void => {
    const screen = id ?? `screen:custom.${keyFromLabel(name) || 'page'}${String(meta.version)}`;
    save.mutate(
      { id: screen, expectedVersion: meta.version, props: { name, elements: [], interface: draft } },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: id === undefined ? `${name} is saved and in the sidebar` : `${name} is saved` });
          setTab(undefined);
          setAt(undefined);
          if (id === undefined) void navigate(`/w/${ws}/s/${screen.slice('screen:'.length)}`, { replace: true });
        },
      },
    );
  };
  const quiet = 'text-night-ink hover:bg-night-raised hover:text-white';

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
                  setTab(missingNeeds(newer, next).length > 0 ? 'data' : 'look');
                }}
              >
                Try version {newer.version}
              </Button>
            ) : m.version !== started.version ? (
              <Button
                variant="ghost"
                className={quiet}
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
              aria-pressed={tab !== undefined}
              className={cn(quiet, tab !== undefined && 'bg-night-raised text-white')}
              onClick={() => {
                setTab(tab === undefined ? 'data' : undefined);
                setAt(undefined);
              }}
            >
              <SlidersHorizontal aria-hidden />
              Edit screen
            </Button>
            {id !== undefined && !changed ? <PublicPageButton screen={id} name={name} className={quiet} /> : null}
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
            <InterfaceFrame
              key={m.version}
              name={name}
              at={{ key: m.key, version: m.version }}
              state={state}
              onPick={pick}
              onSend={send}
              onPhoto={picture}
            />
          )}
        </main>
        {tab !== undefined ? (
          <Editor
            manifest={m}
            draft={draft}
            name={name}
            at={at}
            example={example}
            tab={tab}
            onTab={setTab}
            onAt={setAt}
            onName={setName}
            onChange={setDraft}
            onClose={() => {
              setTab(undefined);
              setAt(undefined);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
