import type { ConnectorParam } from '@ew/shared/contracts';
import {
  Button,
  Checkbox,
  FormField,
  Input,
  OptionSelect,
  SimpleDialog,
  StatusBadge,
  Switch,
  cn,
  useToast,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { Globe, Mail, Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';
import {
  CATEGORY_LABEL,
  OWN_APP_FIELDS,
  authLabel,
  connectorLook,
  madeBy,
  type AvailableConnector,
  type ConnectionView,
} from './domain/connectors';
import { ModuleTile } from '../../shared/ui/module-art';

/** What someone picked in the catalog: a connector, or one of the generic kinds. */
export type CatalogChoice = { readonly kind: 'connector'; readonly connector: AvailableConnector } | { readonly kind: 'http' | 'smtp' };

/** Every service the workspace can connect to, searchable and grouped by what it is for. */
export function ConnectorCatalog({ onPick, onClose }: { onPick: (c: CatalogChoice) => void; onClose: () => void }): ReactElement {
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = (catalog.data ?? []).filter(
    (c) => q === '' || `${c.definition.name} ${c.definition.summary} ${c.definition.category}`.toLowerCase().includes(q),
  );
  const by = new Map<string, AvailableConnector[]>();
  const ordered = [...shown].sort((a, b) => Number(b.featured === true) - Number(a.featured === true));
  for (const c of ordered) by.set(c.definition.category, [...(by.get(c.definition.category) ?? []), c]);
  const groups = [...by.entries()].sort(([a], [b]) => (CATEGORY_LABEL[a] ?? a).localeCompare(CATEGORY_LABEL[b] ?? b));
  const generic = [
    { kind: 'http' as const, name: 'Web API', summary: 'Any API by its address, with a key or token', icon: Globe },
    { kind: 'smtp' as const, name: 'Mail server', summary: 'Send email through your own SMTP server', icon: Mail },
  ].filter((g) => q === '' || `${g.name} ${g.summary}`.toLowerCase().includes(q));
  return (
    <SimpleDialog
      open
      wide
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Add a connection"
      description="Pick the service to connect."
      actions={
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <label className="relative block">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" />
          <Input
            aria-label="Search services"
            placeholder="Search services"
            className="pl-8"
            value={query}
            autoFocus
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
        </label>
        {catalog.error ? <ErrorNote error={catalog.error} /> : null}
        {catalog.isLoading ? (
          <Loading label="Loading services" className="grid gap-2 sm:grid-cols-2">
            <RowsSkeleton rows={6} lead="tile" className="rounded-lg border border-rule p-3" />
          </Loading>
        ) : null}
        {groups.map(([category, list]) => (
          <section key={category} className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-ink-muted">{CATEGORY_LABEL[category] ?? category}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {list.map((c) => (
                <li key={`${c.source}:${c.definition.key}`}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 rounded-lg border border-rule p-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => {
                      onPick({ kind: 'connector', connector: c });
                    }}
                  >
                    <ModuleTile m={connectorLook(c.definition)} size="sm" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-2 font-medium">
                        {c.definition.name}
                        {c.source === 'workspace' ? <StatusBadge>Yours</StatusBadge> : null}
                      </span>
                      <span className="line-clamp-2 text-sm text-ink-muted">{c.definition.summary}</span>
                      {madeBy(c) !== undefined ? <span className="text-xs text-ink-muted">{madeBy(c)}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {generic.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-ink-muted">By hand</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {generic.map((g) => (
                <li key={g.kind}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 rounded-lg border border-rule p-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => {
                      onPick({ kind: g.kind });
                    }}
                  >
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-ink-muted">
                      <g.icon className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{g.name}</span>
                      <span className="text-sm text-ink-muted">{g.summary}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {catalog.data && shown.length === 0 && generic.length === 0 ? (
          <p className="text-ink-muted">Nothing matches “{query}”. Any API can still be added by hand as a web API.</p>
        ) : null}
      </div>
    </SimpleDialog>
  );
}

const keyFrom = (name: string): string => {
  const words = name
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const key = words.map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join('');
  return /^[a-z]/.test(key) ? key.slice(0, 40) : `c${key}`.slice(0, 40);
};

/**
 * Connect a service, or change a connection: the form comes from the connector (environment,
 * fields, secrets, permissions, the app for OAuth). Secrets are never shown again.
 */
export function ConnectorDialog({
  connector,
  existing,
  onClose,
}: {
  connector: AvailableConnector;
  existing?: ConnectionView;
  onClose: () => void;
}): ReactElement {
  const def = connector.definition;
  const cfg = existing?.config as
    { environment?: string; fields?: Record<string, string | number | boolean>; permissions?: string[]; ownApp?: boolean } | undefined;
  const toast = useToast();
  const define = useWrite<{ connection: Record<string, unknown>; version?: number }, ConnectionView>('connections.define');
  const signIn = useWrite<{ key: string }, { url: string }>('connections.startSignIn');
  const [name, setName] = useState(existing?.name ?? def.name);
  const [key, setKey] = useState(existing?.key ?? keyFrom(def.name));
  const [keyTouched, setKeyTouched] = useState(false);
  const [environment, setEnvironment] = useState(cfg?.environment ?? def.environments?.[0]?.key);
  const [fields, setFields] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(cfg?.fields ?? {}).map(([k, v]) => [k, String(v)])),
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [permissions, setPermissions] = useState<string[]>(
    cfg?.permissions ?? def.permissions.filter((p) => p.default !== false || p.required === true).map((p) => p.key),
  );
  const oauth = def.auth.type === 'oauth2';
  const signsIn = def.auth.type === 'oauth2' && def.auth.grant === 'authorizationCode';
  const [ownApp, setOwnApp] = useState(cfg?.ownApp ?? !connector.platformApp);
  const useOwn = oauth && (ownApp || !connector.platformApp);
  const params: readonly ConnectorParam[] = [...def.fields, ...(useOwn ? OWN_APP_FIELDS : [])];
  const set = (p: ConnectorParam, v: string): void => {
    if (p.type === 'secret') setSecrets({ ...secrets, [p.key]: v });
    else setFields({ ...fields, [p.key]: v });
  };
  const connection = {
    key,
    kind: 'connector',
    name,
    config: {
      connector: def.key,
      source: connector.source,
      ...(environment !== undefined ? { environment } : {}),
      fields: Object.fromEntries(
        Object.entries(fields)
          .filter(([k, v]) => v !== '' && params.some((p) => p.key === k && p.type !== 'secret'))
          .map(([k, v]) => {
            const p = params.find((x) => x.key === k);
            return [k, p?.type === 'number' || p?.type === 'integer' ? Number(v) : p?.type === 'boolean' ? v === 'true' : v];
          }),
      ),
      permissions,
      ownApp: useOwn,
    },
    ...(Object.values(secrets).some((v) => v !== '')
      ? { secrets: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== '')) }
      : {}),
  };
  const needsSignIn = signsIn && existing?.signIn?.signedInAt === undefined;
  const save = (): void => {
    define.mutate(
      { connection, ...(existing ? { version: existing.version } : {}) },
      {
        onSuccess: () => {
          if (!needsSignIn) {
            toast({ tone: 'settled', message: `${name} saved` });
            onClose();
            return;
          }
          signIn.mutate(
            { key },
            {
              onSuccess: (r) => {
                window.location.assign(r.url);
              },
            },
          );
        },
      },
    );
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={existing ? `Edit ${existing.name}` : `Connect ${def.name}`}
      description={def.summary}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={define.isPending || signIn.isPending} onClick={save}>
            {needsSignIn ? `Save and sign in to ${def.name}` : 'Save connection'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <ModuleTile m={connectorLook(def)} size="sm" />
          <div className="flex flex-col text-sm">
            <span className="text-ink-muted">{authLabel(def)}</span>
            {def.docs !== undefined ? (
              <a href={def.docs} target="_blank" rel="noreferrer" className="w-fit underline underline-offset-2">
                Where to find these
              </a>
            ) : null}
          </div>
        </div>
        <FormField label="Name" hint="How people and workflows recognise it, such as Main till or Sales team">
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!existing && !keyTouched) setKey(keyFrom(e.target.value));
              }}
            />
          )}
        </FormField>
        {!existing ? (
          <FormField label="Key" hint="How workflows refer to it. Cannot change later.">
            {(p) => (
              <Input
                {...p}
                value={key}
                className="font-mono text-xs"
                onChange={(e) => {
                  setKey(e.target.value);
                  setKeyTouched(true);
                }}
              />
            )}
          </FormField>
        ) : null}
        {def.environments ? (
          <FormField label="Environment" hint="Try things in a sandbox before using real money or messages">
            {(p) => (
              <OptionSelect
                {...p}
                value={environment}
                options={def.environments?.map((e) => ({ value: e.key, label: e.name })) ?? []}
                onValueChange={setEnvironment}
              />
            )}
          </FormField>
        ) : null}
        {oauth && connector.platformApp ? (
          <label className="flex items-center justify-between gap-3 rounded-md border border-rule px-3 py-2 text-sm">
            <span>
              Use our own app
              <span className="block text-xs text-ink-muted">Sign in through an app your organisation registered with {def.name}</span>
            </span>
            <Switch checked={ownApp} onCheckedChange={setOwnApp} />
          </label>
        ) : null}
        {useOwn && signsIn ? (
          <div className="rounded-md bg-muted px-3 py-2 text-xs text-ink-muted">
            <p>In your app’s settings at {def.name}, allow this return address:</p>
            <p className="mt-1 overflow-x-auto font-mono whitespace-nowrap text-ink select-all">{`${location.origin}/oauth/callback`}</p>
          </div>
        ) : null}
        {params.map((p) => (
          <ParamInput
            key={p.key}
            param={p}
            value={p.type === 'secret' ? (secrets[p.key] ?? '') : (fields[p.key] ?? (p.default !== undefined ? String(p.default) : ''))}
            isSet={p.type === 'secret' && existing?.secretsSet.includes(p.key) === true}
            onChange={(v) => {
              set(p, v);
            }}
          />
        ))}
        {def.permissions.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">What it may do</legend>
            {def.permissions.map((p) => (
              <label key={p.key} className={cn('flex items-start gap-2.5 text-sm', p.required === true && 'opacity-80')}>
                <Checkbox
                  className="mt-0.5"
                  checked={p.required === true || permissions.includes(p.key)}
                  disabled={p.required === true}
                  onCheckedChange={(v) => {
                    setPermissions(v === true ? [...permissions, p.key] : permissions.filter((x) => x !== p.key));
                  }}
                />
                <span>
                  {p.label}
                  {p.required === true ? <span className="text-ink-muted"> (always on)</span> : null}
                  {p.description !== undefined ? <span className="block text-xs text-ink-muted">{p.description}</span> : null}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {existing && signsIn && existing.signIn?.signedInAt !== undefined ? (
          <p className="text-xs text-ink-muted">
            Changing the environment, app or permissions signs it out; you sign in again after saving.
          </p>
        ) : null}
        {define.error ? <ErrorNote error={define.error} /> : null}
        {signIn.error ? <ErrorNote error={signIn.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

/** One value a connector asks for, by its type. */
export function ParamInput({
  param,
  value,
  onChange,
  isSet,
}: {
  param: ConnectorParam;
  value: string;
  onChange: (v: string) => void;
  isSet?: boolean;
}): ReactElement {
  const hint = isSet === true ? 'Set. Leave empty to keep it.' : param.description;
  return (
    <FormField label={param.label} hint={hint} required={param.required === true && isSet !== true}>
      {(p) =>
        param.type === 'select' ? (
          <OptionSelect {...p} value={value === '' ? undefined : value} options={param.options ?? []} onValueChange={onChange} />
        ) : param.type === 'boolean' ? (
          <OptionSelect
            {...p}
            value={value === '' ? undefined : value}
            options={[
              { value: 'true', label: 'Yes' },
              { value: 'false', label: 'No' },
            ]}
            onValueChange={onChange}
          />
        ) : (
          <Input
            {...p}
            type={param.type === 'secret' ? 'password' : param.type === 'date' ? 'date' : 'text'}
            inputMode={param.type === 'number' || param.type === 'integer' ? 'decimal' : undefined}
            autoComplete="off"
            placeholder={param.placeholder}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
            }}
          />
        )
      }
    </FormField>
  );
}
