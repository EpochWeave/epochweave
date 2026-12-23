import { Button, Checkbox, FormField, Input, OptionSelect, SimpleDialog, StatusBadge, useToast } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../app/ui';
import { useRead, useWrite } from '../../app/workspace';
import { asText } from '../../domain/values';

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

/** Connections to web APIs and mail servers. Secrets can be replaced but are never shown again. */
export function Connections(): ReactElement {
  const list = useRead<Connection[]>('connections.list');
  const test = useWrite<{ key: string }, { ok: boolean; detail: string }>('connections.test');
  const remove = useWrite<{ key: string }>('connections.remove');
  const toast = useToast();
  const [editing, setEditing] = useState<Connection | 'http' | 'smtp'>();
  const describe = (c: Connection): string =>
    c.kind === 'http'
      ? asText(c.config['baseUrl'])
      : `${asText(c.config['host'])}:${asText(c.config['port'])} as ${asText(c.config['from'])}`;
  return (
    <Section
      title="Connections"
      actions={
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing('http');
            }}
          >
            Add web API
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing('smtp');
            }}
          >
            Add mail server
          </Button>
        </div>
      }
    >
      <p className="max-w-prose text-ink-muted">
        Workflows and modules reach other services through these. Requests to private network addresses are refused.
      </p>
      {list.error ? <ErrorNote error={list.error} /> : null}
      {remove.error ? <ErrorNote error={remove.error} /> : null}
      <ul>
        {(list.data ?? []).map((c) => (
          <li key={c.key} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule py-3">
            <div className="min-w-0">
              <p className="font-medium">
                {c.name} <StatusBadge>{c.kind === 'http' ? 'Web API' : 'Mail server'}</StatusBadge>
              </p>
              <p className="truncate text-sm text-ink-muted">{describe(c)}</p>
              {c.secretsSet.length > 0 ? <p className="text-sm text-ink-muted">Secrets set: {c.secretsSet.join(', ')}</p> : null}
            </div>
            <div className="flex gap-1">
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
                          message: `${c.name}: ${r.ok ? 'reachable' : 'not reachable'} (${r.detail})`,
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
                onClick={() => {
                  setEditing(c);
                }}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  remove.mutate({ key: c.key });
                }}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
        {list.data?.length === 0 ? <li className="py-3 text-ink-muted">No connections yet.</li> : null}
      </ul>
      {editing !== undefined ? (
        <ConnectionEditor
          kind={typeof editing === 'string' ? editing : editing.kind}
          existing={typeof editing === 'string' ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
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
