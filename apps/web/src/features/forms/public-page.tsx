import { displayFormats, FormSkeleton, Loading, TextSkeleton } from '@ew/ui/components';
import { DEFAULT_WORKSPACE_SETTINGS, type InterfaceState, type PublicPage, type WorkspaceSettingsDoc } from '@ew/shared/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { FileLinks } from '../../shared/format/files';
import { accentVars, Appearance, useColourMode } from '../../shared/workspace/appearance';
import { useSession } from '../../shared/workspace/session';
import { InterfaceFrame, type Sent } from '../interfaces';
import { FormBody, FormLayout } from './form-body';

/** What another visitor just took shows as taken within this long. */
const REFRESH_MS = 60_000;

/** /p/:address. A form or a screen that anybody may open; it knows nothing of the workspace but what it is given. */
export function PublicPageView(): ReactElement {
  const { address = '' } = useParams();
  const { api } = useSession();
  const at = `/v1/public/${encodeURIComponent(address)}`;
  const page = useQuery({
    queryKey: ['public', address],
    queryFn: () => api.request<PublicPage>('GET', at),
    retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500),
    refetchInterval: (q) => (q.state.data?.kind === 'interface' ? REFRESH_MS : false),
  });
  const name = page.data?.name;
  useEffect(() => {
    if (name !== undefined) document.title = name;
  }, [name]);
  if (page.data) return <Opened page={page.data} at={at} />;
  if (page.error) return <NotOpen error={page.error} />;
  return (
    <Loading className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="bg-sunken px-5 py-10 lg:px-12 lg:py-16">
        <div className="text-3xl">
          <TextSkeleton className="w-56" />
        </div>
      </div>
      <div className="max-w-lg px-5 py-10 lg:px-16 lg:py-16">
        <FormSkeleton fields={4} />
      </div>
    </Loading>
  );
}

function NotOpen({ error }: { error: unknown }): ReactElement {
  const busy = error instanceof ApiError && error.status === 429;
  const gone = error instanceof ApiError && (error.status === 404 || error.status === 422);
  return (
    <main className="grid min-h-dvh place-content-center gap-3 bg-paper p-8 text-center">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">
        {gone ? 'This page is not open' : busy ? 'One moment' : 'This page could not be opened'}
      </h1>
      <p className="mx-auto max-w-sm text-ink-muted">
        {gone
          ? 'It may have been closed, or the address was copied without its end. Ask whoever sent it to you.'
          : busy
            ? 'It was opened many times from here. Wait a minute and open it again.'
            : 'Check your connection and open it again.'}
      </p>
    </main>
  );
}

function Opened({ page, at }: { page: PublicPage; at: string }): ReactElement {
  const settings = useMemo<WorkspaceSettingsDoc>(
    () => ({
      ...DEFAULT_WORKSPACE_SETTINGS,
      name: page.client.name,
      locale: { ...DEFAULT_WORKSPACE_SETTINGS.locale, ...page.formats, timeZone: page.timeZone },
      branding: { ...DEFAULT_WORKSPACE_SETTINGS.branding, ...page.client.branding },
    }),
    [page],
  );
  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <Appearance settings={settings} prefs={undefined} />
      {page.kind === 'form' ? <Form page={page} at={at} /> : <Interface page={page} at={at} />}
    </main>
  );
}

function Form({ page, at }: { page: Extract<PublicPage, { kind: 'form' }>; at: string }): ReactElement {
  const { api } = useSession();
  const [website, setWebsite] = useState('');
  const { fields, intro, button, thanks } = page.form;
  return (
    <FormLayout client={page.client.name} logo={page.client.logo} title={page.name} intro={intro}>
      <FormBody
        asked={fields}
        button={button}
        thanks={thanks}
        onSend={(id, values) => api.request('POST', `${at}/form`, { id, values, ...(website !== '' ? { website } : {}) })}
      >
        {/* Nobody sees or reaches this box; programs that fill in every box give themselves away. */}
        <div aria-hidden className="absolute left-[-9999px] h-px w-px overflow-hidden">
          <input
            tabIndex={-1}
            autoComplete="off"
            name="website"
            value={website}
            onChange={(e) => {
              setWebsite(e.target.value);
            }}
          />
        </div>
      </FormBody>
    </FormLayout>
  );
}

function Interface({ page, at }: { page: Extract<PublicPage, { kind: 'interface' }>; at: string }): ReactElement {
  const { api } = useSession();
  const client = useQueryClient();
  const mode = useColourMode();
  const { accent } = page.client.branding;
  const state = useMemo<InterfaceState>(
    () => ({
      ...page.content,
      formats: displayFormats(),
      theme: { dark: mode === 'dark', vars: accent ? accentVars(accent, mode) : {} },
      fitting: { on: false },
    }),
    [page.content, accent, mode],
  );
  const send = useCallback(
    async (sent: Sent) => {
      try {
        await api.request('POST', `${at}/send`, { id: crypto.randomUUID(), ...sent });
      } finally {
        // What is taken or left has changed, or was old.
        void client.invalidateQueries({ queryKey: ['public'] });
      }
    },
    [api, at, client],
  );
  const links = useRef(new Map<string, Promise<Readonly<Record<string, FileLinks>>>>());
  const { rows } = page.content;
  const picture = useCallback(
    async (photo: string, large: boolean): Promise<Blob | null> => {
      const n = rows.findIndex((r) => Object.values(r.cells).some((c) => Array.isArray(c) && c.includes(photo)));
      if (n < 0) return null;
      // Links are asked for by the hundred rows the picture is among, once.
      const from = Math.floor(n / 100) * 100;
      const records = rows.slice(from, from + 100).map((r) => r.id);
      const key = `${String(from)}:${records[0] ?? ''}`;
      const asked =
        links.current.get(key) ??
        api.request<{ files: Readonly<Record<string, FileLinks>> }>('POST', `${at}/pictures`, { records }).then((r) => r.files);
      links.current.set(key, asked);
      const link = await asked.then(
        (files) => files[photo],
        () => undefined,
      );
      const src = large ? (link?.view ?? link?.preview) : (link?.preview ?? link?.view);
      if (src === undefined) return null;
      const answer = await fetch(src, { cache: 'no-store', credentials: 'omit' });
      // The link ran out: the next picture asks for new ones.
      if (!answer.ok) links.current.delete(key);
      return answer.ok ? await answer.blob() : null;
    },
    [api, at, rows],
  );
  return (
    <div className="flex h-dvh flex-col">
      <InterfaceFrame name={page.name} at={page.manifest} state={state} onPick={ignore} onSend={send} onPhoto={picture} />
    </div>
  );
}

const ignore = (): void => undefined;
