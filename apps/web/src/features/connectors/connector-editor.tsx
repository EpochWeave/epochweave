import type { ConnectorAction, ConnectorDefinition, ConnectorParam, ConnectorTrigger } from '@ew/shared/contracts';
import {
  Button,
  FormField,
  Input,
  OptionSelect,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useToast,
} from '@ew/ui/components';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';
import { CATEGORY_LABEL, authLabel, connectorLook, type ConnectionView } from './domain/connectors';
import { ParamInput } from './connect';
import { ModuleTile } from '../../shared/ui/module-art';

interface Issue {
  readonly path: string;
  readonly message: string;
}
type Draft = Record<string, unknown>;

const MAX_LOGO = 150_000;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** The draft with one top-level value changed; empty text removes optional values. */
function withValue(d: Draft, key: string, value: string | undefined): Draft {
  if (value !== undefined && value !== '') return { ...d, [key]: value };
  return Object.fromEntries(Object.entries(d).filter(([k]) => k !== key));
}

/**
 * One connector: details in a form, sign-in, actions and triggers to read and try, and the whole
 * definition as JSON with every problem shown as you type. Saved only when it has no problems.
 */
export function ConnectorEditor({
  initial,
  version,
  onSaved,
  onClose,
}: {
  initial: Draft;
  version?: number;
  onSaved: (key: string) => void;
  onClose: () => void;
}): ReactElement {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(initial);
  const [checked, setChecked] = useState<Draft>(initial);
  const [tab, setTab] = useState('details');
  const [text, setText] = useState(() => JSON.stringify(initial, null, 2));
  const [jsonError, setJsonError] = useState<string>();
  const [trying, setTrying] = useState<ConnectorAction>();
  const [removing, setRemoving] = useState(false);
  const isNew = version === undefined;
  // Check a moment after typing stops, not on every key.
  useEffect(() => {
    const t = setTimeout(() => {
      setChecked(draft);
    }, 400);
    return () => {
      clearTimeout(t);
    };
  }, [draft]);
  const check = useRead<{ issues: readonly Issue[] }>('connectors.check', { definition: checked }, { keepPrevious: true });
  const issues = check.data?.issues ?? [];
  const save = useWrite<{ definition: Draft; version?: number }, { definition: ConnectorDefinition }>('connectors.save');
  const remove = useWrite<{ key: string }>('connectors.remove');
  const update = (d: Draft): void => {
    setDraft(d);
    setText(JSON.stringify(d, null, 2));
  };
  const def = draft as unknown as Partial<ConnectorDefinition>;
  const actions = list<ConnectorAction>(draft['actions']);
  const triggers = list<ConnectorTrigger>(draft['triggers']);
  const fields = list<ConnectorParam>(draft['fields']);
  const permissions = list<{ key: string; label: string; description?: string; required?: boolean }>(draft['permissions']);
  const look = connectorLook({
    key: str(draft['key']) || 'connector',
    name: str(draft['name']) || 'Connector',
    ...(typeof draft['logo'] === 'string' ? { logo: draft['logo'] } : {}),
    ...(typeof draft['accent'] === 'string' ? { accent: draft['accent'] } : {}),
  });
  const text1 = (key: string, label: string, hint?: string, opts: { mono?: boolean; disabled?: boolean } = {}): ReactElement => (
    <FormField label={label} hint={hint}>
      {(p) => (
        <Input
          {...p}
          disabled={opts.disabled}
          className={opts.mono === true ? 'font-mono text-xs' : undefined}
          value={str(draft[key])}
          onChange={(e) => {
            update(withValue(draft, key, e.target.value));
          }}
        />
      )}
    </FormField>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon-sm" aria-label="Back to connectors" onClick={onClose}>
            <ArrowLeft aria-hidden />
          </Button>
          <ModuleTile m={look} size="sm" />
          <div className="min-w-0">
            <h2 className="truncate text-md font-semibold">{str(draft['name']) || 'New connector'}</h2>
            <p className="text-sm text-ink-muted">
              {isNew ? 'Not saved yet' : `Version ${str(draft['version'])}`}
              {issues.length > 0 ? `, ${String(issues.length)} ${issues.length === 1 ? 'problem' : 'problems'} to fix` : ''}
            </p>
          </div>
        </div>
        <div className="flex gap-1">
          {!isNew ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-refused"
              onClick={() => {
                setRemoving(true);
              }}
            >
              Remove
            </Button>
          ) : null}
          <Button
            size="sm"
            disabled={save.isPending || issues.length > 0 || jsonError !== undefined || check.isFetching}
            onClick={() => {
              save.mutate(
                { definition: draft, ...(version !== undefined ? { version } : {}) },
                {
                  onSuccess: (r) => {
                    toast({ tone: 'settled', message: `${r.definition.name} saved` });
                    onSaved(r.definition.key);
                  },
                },
              );
            }}
          >
            {isNew ? 'Save connector' : 'Save changes'}
          </Button>
        </div>
      </div>
      {save.error ? <ErrorNote error={save.error} /> : null}
      {issues.length > 0 ? (
        <div role="status" className="rounded-md border border-attention/30 bg-attention-soft px-3 py-2 text-sm">
          <p className="mb-1 font-medium text-attention">Fix these before saving</p>
          <ul className="flex flex-col gap-0.5">
            {issues.slice(0, 12).map((i) => (
              <li key={`${i.path}:${i.message}`}>
                <span className="font-mono text-xs text-ink-muted">{i.path}</span> {i.message}
              </li>
            ))}
            {issues.length > 12 ? <li className="text-ink-muted">and {issues.length - 12} more</li> : null}
          </ul>
        </div>
      ) : null}
      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v === 'json') setText(JSON.stringify(draft, null, 2));
          setTab(v);
        }}
      >
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="signin">Connecting</TabsTrigger>
          <TabsTrigger value="actions">Actions ({actions.length})</TabsTrigger>
          <TabsTrigger value="triggers">Triggers ({triggers.length})</TabsTrigger>
          <TabsTrigger value="json">Definition</TabsTrigger>
        </TabsList>

        <TabsContent value="details" className="flex max-w-2xl flex-col gap-4 pt-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {text1('name', 'Name')}
            {text1('key', 'Key', isNew ? 'Lowercase letters, digits and dashes. Cannot change later.' : 'Cannot change', {
              mono: true,
              disabled: !isNew,
            })}
          </div>
          {text1('summary', 'Summary', 'One line on what the service does for you')}
          <FormField label="Description">
            {(p) => (
              <Textarea
                {...p}
                rows={4}
                value={str(draft['description'])}
                onChange={(e) => {
                  update(withValue(draft, 'description', e.target.value));
                }}
              />
            )}
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Kind of service">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={str(draft['category']) || 'other'}
                  options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))}
                  onValueChange={(v) => {
                    update({ ...draft, category: v });
                  }}
                />
              )}
            </FormField>
            {text1('version', 'Version', 'Raise it when actions change, such as 1.1.0', { mono: true })}
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <FormField label="Logo" hint="PNG, JPEG, WebP or SVG, up to 150 KB">
              {(p) => (
                <Input
                  {...p}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > MAX_LOGO) {
                      toast({ tone: 'refused', message: 'The logo is larger than 150 KB' });
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') update({ ...draft, logo: reader.result });
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              )}
            </FormField>
            <FormField label="Colour" hint="Behind its initial when there is no logo">
              {(p) => (
                <span className="flex items-center gap-3">
                  <span className="w-16 shrink-0">
                    <Input
                      {...p}
                      type="color"
                      className="h-9 cursor-pointer p-1"
                      value={str(draft['accent']) || '#4b5563'}
                      onChange={(e) => {
                        update({ ...draft, accent: e.target.value });
                      }}
                    />
                  </span>
                  {typeof draft['logo'] === 'string' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        update(withValue(draft, 'logo', undefined));
                      }}
                    >
                      Remove the logo
                    </Button>
                  ) : null}
                </span>
              )}
            </FormField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {text1('website', 'Website')}
            {text1('docs', 'Where people find their keys', 'A help page shown when connecting')}
          </div>
        </TabsContent>

        <TabsContent value="signin" className="flex max-w-2xl flex-col gap-5 pt-4">
          <dl className="grid grid-cols-[minmax(8rem,12rem)_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-ink-muted">Sign-in</dt>
            <dd>{def.auth ? authLabel(def as ConnectorDefinition) : 'Not set'}</dd>
            <dt className="text-ink-muted">Requests go to</dt>
            <dd className="font-mono text-xs break-all whitespace-pre-line">
              {def.environments ? def.environments.map((e) => `${e.name}: ${e.baseUrl}`).join('\n') : str(draft['baseUrl'])}
            </dd>
          </dl>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">What people enter</h3>
            {fields.length === 0 ? <p className="text-sm text-ink-muted">Nothing.</p> : null}
            <ul className="flex flex-col gap-1 text-sm">
              {fields.map((f) => (
                <li key={f.key} className="flex items-center gap-2">
                  {f.label}
                  {f.type === 'secret' ? <StatusBadge>Secret</StatusBadge> : null}
                  {f.required === true ? <span className="text-ink-muted">(required)</span> : null}
                </li>
              ))}
            </ul>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Permissions people choose from</h3>
            {permissions.length === 0 ? <p className="text-sm text-ink-muted">None: every action is always allowed.</p> : null}
            <ul className="flex flex-col gap-1.5 text-sm">
              {permissions.map((p) => (
                <li key={p.key}>
                  {p.label}
                  {p.required === true ? <span className="text-ink-muted"> (always on)</span> : null}
                  {p.description !== undefined ? <span className="block text-xs text-ink-muted">{p.description}</span> : null}
                </li>
              ))}
            </ul>
          </section>
          <p className="text-sm text-ink-muted">Change sign-in, fields and permissions in the definition.</p>
        </TabsContent>

        <TabsContent value="actions" className="pt-4">
          {actions.length === 0 ? <p className="text-sm text-ink-muted">No actions yet. Add them in the definition.</p> : null}
          <ul>
            {actions.map((a) => (
              <li key={a.key} className="flex flex-wrap items-center gap-3 border-b border-rule py-2.5">
                <StatusBadge tone={a.kind === 'read' ? 'neutral' : 'thread'} className="w-16 justify-center font-mono text-[11px]">
                  {a.request.method}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {a.name}
                    {a.destructive === true ? <StatusBadge tone="refused">Cannot be undone</StatusBadge> : null}
                    {a.kind === 'read' ? <span className="text-xs font-normal text-ink-muted">looks up</span> : null}
                  </p>
                  <p className="truncate font-mono text-xs text-ink-muted">{a.request.path}</p>
                </div>
                <span className="hidden text-xs text-ink-muted sm:block">
                  {a.input.length} {a.input.length === 1 ? 'input' : 'inputs'}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isNew}
                  title={isNew ? 'Save first' : undefined}
                  onClick={() => {
                    setTrying(a);
                  }}
                >
                  Try
                </Button>
              </li>
            ))}
          </ul>
        </TabsContent>

        <TabsContent value="triggers" className="pt-4">
          {triggers.length === 0 ? (
            <p className="text-sm text-ink-muted">No triggers. Add them in the definition to start workflows.</p>
          ) : null}
          <ul>
            {triggers.map((t) => (
              <li key={t.key} className="flex items-center gap-3 border-b border-rule py-2.5">
                <StatusBadge className="w-20 justify-center">{t.kind === 'poll' ? 'Checked' : 'Sent to us'}</StatusBadge>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{t.name}</p>
                  <p className="text-xs text-ink-muted">
                    {t.kind === 'poll'
                      ? `Every ${String(t.intervalMinutes)} minutes`
                      : t.signature
                        ? 'Signed by the service'
                        : 'At a secret address'}
                    {t.output.length > 0 ? `. Gives ${t.output.map((o) => o.label.toLowerCase()).join(', ')}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </TabsContent>

        <TabsContent value="json" className="pt-4">
          <FormField
            label="Definition as JSON"
            error={jsonError}
            hint="Every value a request sends can use {{ fields.x }}, {{ input.x }} and functions such as base64()"
          >
            {(p) => (
              <Textarea
                {...p}
                rows={28}
                spellCheck={false}
                className="font-mono text-xs"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  try {
                    const parsed = JSON.parse(e.target.value) as unknown;
                    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
                    setDraft(parsed as Draft);
                    setJsonError(undefined);
                  } catch {
                    setJsonError('Not valid JSON yet');
                  }
                }}
              />
            )}
          </FormField>
        </TabsContent>
      </Tabs>
      {trying ? (
        <TryAction
          connector={str(draft['key'])}
          action={trying}
          onClose={() => {
            setTrying(undefined);
          }}
        />
      ) : null}
      {removing ? (
        <SimpleDialog
          open
          onOpenChange={(o) => {
            if (!o) setRemoving(false);
          }}
          title={`Remove ${str(draft['name'])}?`}
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setRemoving(false);
                }}
              >
                Keep it
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate({ key: str(draft['key']) }, { onSuccess: onClose });
                }}
              >
                Remove connector
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-2">
            <p className="text-sm text-ink-muted">Connections that use it must be removed first.</p>
            {remove.error ? <ErrorNote error={remove.error} /> : null}
          </div>
        </SimpleDialog>
      ) : null}
    </div>
  );
}

/** Run one action against a connection of this connector, to see what it sends back. */
function TryAction({ connector, action, onClose }: { connector: string; action: ConnectorAction; onClose: () => void }): ReactElement {
  const connections = useRead<ConnectionView[]>('connections.list');
  const usable = (connections.data ?? []).filter(
    (c) => c.kind === 'connector' && (c.config as { connector?: string }).connector === connector,
  );
  const [connection, setConnection] = useState<string>();
  const [values, setValues] = useState<Record<string, string>>({});
  const read = useWrite<{ connection: string; action: string; input: Record<string, string> }>('connections.read');
  const act = useWrite<{ connection: string; action: string; input: Record<string, string> }>('connections.act');
  const run = action.kind === 'read' ? read : act;
  const chosen = connection ?? usable[0]?.key;
  const input = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
  return (
    <SimpleDialog
      open
      wide
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Try: ${action.name}`}
      description={action.kind === 'read' ? 'This only looks.' : 'This really sends or changes something in the service.'}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            variant={action.destructive === true ? 'destructive' : 'default'}
            disabled={chosen === undefined || run.isPending}
            onClick={() => {
              if (chosen !== undefined) run.mutate({ connection: chosen, action: action.key, input });
            }}
          >
            {action.kind === 'read' ? 'Look it up' : 'Run it for real'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {usable.length === 0 && connections.data ? (
          <p className="text-sm text-ink-muted">Connect this connector under Connections first, then try its actions here.</p>
        ) : (
          <FormField label="Connection">
            {(p) => (
              <OptionSelect
                {...p}
                value={chosen}
                loading={connections.isLoading}
                options={usable.map((c) => ({ value: c.key, label: c.name }))}
                onValueChange={setConnection}
              />
            )}
          </FormField>
        )}
        {action.input.map((param) => (
          <ParamInput
            key={param.key}
            param={param}
            value={values[param.key] ?? ''}
            onChange={(v) => {
              setValues({ ...values, [param.key]: v });
            }}
          />
        ))}
        {run.error ? <ErrorNote error={run.error} /> : null}
        {run.data !== undefined ? (
          <FormField label="What came back">
            {(p) => <Textarea {...p} readOnly rows={12} className="font-mono text-xs" value={JSON.stringify(run.data, null, 2)} />}
          </FormField>
        ) : null}
      </div>
    </SimpleDialog>
  );
}
