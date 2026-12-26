import { Button, Checkbox, FormField, Input, OptionSelect, SimpleDialog, StatusBadge, useToast } from '@ew/ui/components';
import { Globe, Mail } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { ErrorNote, Section } from '../../app/ui';
import { useRead, useWrite } from '../../app/workspace';
import { connectorLook, signInState, updateFor, type AvailableConnector, type ConnectionView } from '../../domain/connectors';
import { asText } from '../../domain/values';
import { ConnectorCatalog, ConnectorDialog } from './connect';
import { ModuleTile } from './module-art';

type Auth =
  | { scheme: 'none' }
  | { scheme: 'bearer' }
  | { scheme: 'basic' }
  | { scheme: 'header'; header: string }
  | { scheme: 'query'; param: string };
interface Connection {
  readonly key: string;
  readonly kind: 'http' | 'smtp';
  readonly name: string;
  readonly config: Record<string, unknown>;
  readonly secretsSet: readonly string[];
  readonly version: number;
}

/**
 * Connections to services: connectors (with their sign-in and permissions), web APIs and mail
 * servers. Secrets can be replaced but are never shown again.
 */
export function Connections(): ReactElement {
  const list = useRead<ConnectionView[]>('connections.list');
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const test = useWrite<{ key: string }, { ok: boolean; detail: string }>('connections.test');
  const remove = useWrite<{ key: string }>('connections.remove');
  const signIn = useWrite<{ key: string }, { url: string }>('connections.startSignIn');
  const upgrade = useWrite<{ key: string }, { from?: string; to: string }>('connections.upgrade');
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<
    { kind: 'http' | 'smtp'; existing?: Connection } | { kind: 'connector'; connector: AvailableConnector; existing?: ConnectionView }
  >();
  const [removing, setRemoving] = useState<ConnectionView>();
  const connected = params.get('connected');
  useEffect(() => {
    if (connected === null) return;
    toast({ tone: 'settled', message: 'Signed in. The connection is ready.' });
    params.delete('connected');
    setParams(params, { replace: true });
  }, [connected, params, setParams, toast]);
  const connectorOf = (c: ConnectionView): AvailableConnector | undefined => {
    const cfg = c.config as { connector?: string; source?: string };
    return catalog.data?.find((x) => x.definition.key === cfg.connector && x.source === cfg.source);
  };
  const describe = (c: ConnectionView): string => {
    if (c.kind === 'http') return asText(c.config['baseUrl']);
    if (c.kind === 'smtp') return `${asText(c.config['host'])}:${asText(c.config['port'])} as ${asText(c.config['from'])}`;
    const def = connectorOf(c)?.definition;
    const cfg = c.config as { environment?: string; permissions?: string[] };
    const env = def?.environments?.find((e) => e.key === cfg.environment)?.name;
    const perms = (cfg.permissions ?? []).map((k) => def?.permissions.find((p) => p.key === k)?.label ?? k);
    return [env, perms.length > 0 ? `May: ${perms.join(', ').toLowerCase()}` : undefined].filter(Boolean).join('. ');
  };
  return (
    <Section
      title="Connections"
      actions={
        <Button
          size="sm"
          onClick={() => {
            setPicking(true);
          }}
        >
          Add connection
        </Button>
      }
    >
      <p className="max-w-prose text-ink-muted">
        Workflows, modules and the assistant reach other services through these. Requests to private network addresses are refused.
      </p>
      {list.error ? <ErrorNote error={list.error} /> : null}
      {remove.error ? <ErrorNote error={remove.error} /> : null}
      {signIn.error ? <ErrorNote error={signIn.error} /> : null}
      {upgrade.error ? <ErrorNote error={upgrade.error} /> : null}
      <ul>
        {(list.data ?? []).map((c) => {
          const connector = c.kind === 'connector' ? connectorOf(c) : undefined;
          const state = signInState(connector?.definition, c);
          const update = c.kind === 'connector' ? updateFor(connector, c.config) : undefined;
          return (
            <li key={c.key} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule py-3">
              <div className="flex min-w-0 items-center gap-3">
                {connector ? (
                  <ModuleTile m={connectorLook(connector.definition)} size="sm" />
                ) : (
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-ink-muted">
                    {c.kind === 'smtp' ? <Mail className="size-4" /> : <Globe className="size-4" />}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {c.name}
                    <StatusBadge>
                      {connector
                        ? connector.definition.name
                        : c.kind === 'http'
                          ? 'Web API'
                          : c.kind === 'smtp'
                            ? 'Mail server'
                            : 'Connector'}
                    </StatusBadge>
                    {state === 'signedIn' ? <StatusBadge tone="settled">Signed in</StatusBadge> : null}
                    {state === 'needed' ? <StatusBadge tone="attention">Needs sign-in</StatusBadge> : null}
                    {update !== undefined ? <StatusBadge tone="thread">Update available</StatusBadge> : null}
                  </p>
                  <p className="truncate text-sm text-ink-muted">{describe(c)}</p>
                </div>
              </div>
              <div className="flex gap-1">
                {state === 'needed' ? (
                  <Button
                    size="sm"
                    disabled={signIn.isPending}
                    onClick={() => {
                      signIn.mutate(
                        { key: c.key },
                        {
                          onSuccess: (r) => {
                            window.location.assign(r.url);
                          },
                        },
                      );
                    }}
                  >
                    Sign in
                  </Button>
                ) : null}
                {update !== undefined ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={upgrade.isPending}
                    onClick={() => {
                      upgrade.mutate(
                        { key: c.key },
                        {
                          onSuccess: (r) => {
                            toast({ tone: 'settled', message: `${c.name} now uses version ${r.to}.` });
                          },
                        },
                      );
                    }}
                  >
                    Update to {update}
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={test.isPending}
                  onClick={() => {
                    test.mutate(
                      { key: c.key },
                      {
                        onSuccess: (r) => {
                          toast({
                            tone: r.ok ? 'settled' : 'refused',
                            message: `${c.name}: ${r.ok ? 'works' : 'does not work'} (${r.detail})`,
                          });
                        },
                      },
                    );
                  }}
                >
                  Test
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={c.kind === 'connector' && !connector}
                  onClick={() => {
                    if (c.kind === 'connector') {
                      if (connector) setEditing({ kind: 'connector', connector, existing: c });
                    } else setEditing({ kind: c.kind, existing: c as Connection });
                  }}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setRemoving(c);
                  }}
                >
                  Remove
                </Button>
              </div>
            </li>
          );
        })}
        {list.data?.length === 0 ? (
          <li className="py-3 text-ink-muted">No connections yet. Add one to use a service in workflows.</li>
        ) : null}
      </ul>
      {picking ? (
        <ConnectorCatalog
          onClose={() => {
            setPicking(false);
          }}
          onPick={(choice) => {
            setPicking(false);
            setEditing(choice.kind === 'connector' ? { kind: 'connector', connector: choice.connector } : { kind: choice.kind });
          }}
        />
      ) : null}
      {editing?.kind === 'connector' ? (
        <ConnectorDialog
          connector={editing.connector}
          {...(editing.existing ? { existing: editing.existing } : {})}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : editing !== undefined ? (
        <ConnectionEditor
          kind={editing.kind}
          existing={editing.existing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
      {removing ? (
        <SimpleDialog
          open
          onOpenChange={(o) => {
            if (!o) setRemoving(undefined);
          }}
          title={`Remove ${removing.name}?`}
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setRemoving(undefined);
                }}
              >
                Keep it
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate(
                    { key: removing.key },
                    {
                      onSuccess: () => {
                        setRemoving(undefined);
                      },
                    },
                  );
                }}
              >
                Remove connection
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-muted">
            Its secrets and sign-in are deleted. Workflows that use it fail until it is set up again.
          </p>
        </SimpleDialog>
      ) : null}
    </Section>
  );
}

function ConnectionEditor({
  kind,
  existing,
  onClose,
}: {
  kind: 'http' | 'smtp';
  existing: Connection | undefined;
  onClose: () => void;
}): ReactElement {
  const define = useWrite<{ connection: Record<string, unknown>; version?: number }>('connections.define');
  const toast = useToast();
  const cfg = existing?.config ?? {};
  const [key, setKey] = useState(existing?.key ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(asText(cfg['baseUrl']) || 'https://');
  const [auth, setAuth] = useState<Auth>((cfg['auth'] as Auth | undefined) ?? { scheme: 'none' });
  const [host, setHost] = useState(asText(cfg['host']));
  const [port, setPort] = useState(asText(cfg['port']) || '587');
  const [secure, setSecure] = useState(cfg['secure'] === true);
  const [from, setFrom] = useState(asText(cfg['from']));
  // Secrets start empty: leaving one empty keeps the stored value.
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const secret = (k: string, label: string): ReactElement => (
    <FormField key={k} label={label} hint={existing?.secretsSet.includes(k) === true ? 'Set. Leave empty to keep it.' : undefined}>
      {(p) => (
        <Input
          {...p}
          type="password"
          autoComplete="off"
          value={secrets[k] ?? ''}
          onChange={(e) => {
            setSecrets({ ...secrets, [k]: e.target.value });
          }}
        />
      )}
    </FormField>
  );
  const filled = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== ''));
  const connection =
    kind === 'http'
      ? {
          key,
          kind,
          name,
          config: { baseUrl, auth, headers: cfg['headers'] ?? {}, timeoutMs: cfg['timeoutMs'] ?? 10_000 },
          ...(Object.keys(filled).length > 0 ? { secrets: filled } : {}),
        }
      : {
          key,
          kind,
          name,
          config: { host, port: Number(port), secure, from },
          ...(Object.keys(filled).length > 0 ? { secrets: filled } : {}),
        };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={existing ? `Edit ${existing.name}` : kind === 'http' ? 'Add a web API' : 'Add a mail server'}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={define.isPending}
            onClick={() => {
              define.mutate(
                { connection, ...(existing ? { version: existing.version } : {}) },
                {
                  onSuccess: () => {
                    toast({ tone: 'settled', message: 'Connection saved' });
                    onClose();
                  },
                },
              );
            }}
          >
            Save connection
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Key" hint="How workflows refer to it, such as payments. Cannot change later.">
          {(p) => (
            <Input
              {...p}
              disabled={existing !== undefined}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
              }}
            />
          )}
        </FormField>
        {kind === 'http' ? (
          <>
            <FormField label="Base URL">
              {(p) => (
                <Input
                  {...p}
                  type="url"
                  value={baseUrl}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                  }}
                />
              )}
            </FormField>
            <FormField label="Authentication">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={auth.scheme}
                  onValueChange={(s) => {
                    setAuth(
                      s === 'header'
                        ? { scheme: 'header', header: 'X-Api-Key' }
                        : s === 'query'
                          ? { scheme: 'query', param: 'api_key' }
                          : { scheme: s as 'none' | 'bearer' | 'basic' },
                    );
                  }}
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'bearer', label: 'Bearer token' },
                    { value: 'basic', label: 'User name and password' },
                    { value: 'header', label: 'Key in a header' },
                    { value: 'query', label: 'Key in the URL' },
                  ]}
                />
              )}
            </FormField>
            {auth.scheme === 'header' ? (
              <FormField label="Header name">
                {(p) => (
                  <Input
                    {...p}
                    value={auth.header}
                    onChange={(e) => {
                      setAuth({ scheme: 'header', header: e.target.value });
                    }}
                  />
                )}
              </FormField>
            ) : null}
            {auth.scheme === 'query' ? (
              <FormField label="Parameter name">
                {(p) => (
                  <Input
                    {...p}
                    value={auth.param}
                    onChange={(e) => {
                      setAuth({ scheme: 'query', param: e.target.value });
                    }}
                  />
                )}
              </FormField>
            ) : null}
            {auth.scheme === 'bearer' ? secret('token', 'Token') : null}
            {auth.scheme === 'basic' ? [secret('username', 'User name'), secret('password', 'Password')] : null}
            {auth.scheme === 'header' || auth.scheme === 'query' ? secret('value', 'Key') : null}
          </>
        ) : (
          <>
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <FormField label="Host">
                {(p) => (
                  <Input
                    {...p}
                    value={host}
                    onChange={(e) => {
                      setHost(e.target.value);
                    }}
                  />
                )}
              </FormField>
              <FormField label="Port">
                {(p) => (
                  <Input
                    {...p}
                    inputMode="numeric"
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                    }}
                  />
                )}
              </FormField>
            </div>
            <label className="inline-flex items-center gap-2">
              <Checkbox
                checked={secure}
                onCheckedChange={(v) => {
                  setSecure(v === true);
                }}
              />
              TLS from the start (usually port 465). Otherwise STARTTLS is required.
            </label>
            <FormField label="From address">
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                  }}
                />
              )}
            </FormField>
            {secret('username', 'User name')}
            {secret('password', 'Password')}
          </>
        )}
        {define.error ? <ErrorNote error={define.error} /> : null}
      </div>
    </SimpleDialog>
  );
}
