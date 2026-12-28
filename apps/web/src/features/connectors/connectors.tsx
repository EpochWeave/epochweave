import {
  Button,
  Checkbox,
  FormField,
  Input,
  SimpleDialog,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { Plug } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';
import { CATEGORY_LABEL, blankConnector, connectorLook, type AvailableConnector } from './domain/connectors';
import { ConnectorEditor } from './connector-editor';
import { ModuleTile } from '../../shared/ui/module-art';

interface Operation {
  readonly key: string;
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly tag?: string;
  readonly kind: 'read' | 'write';
}
interface Imported {
  readonly definition: Record<string, unknown>;
  readonly operations: readonly Operation[];
  readonly warnings: readonly string[];
}

/**
 * The workspace's own connectors: services described once (by hand or from their API
 * description) so they can be connected, used in workflows and by the assistant.
 */
export function Connectors(): ReactElement {
  const [params, setParams] = useSearchParams();
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const [draft, setDraft] = useState<Record<string, unknown>>();
  const [importing, setImporting] = useState(false);
  const open = params.get('connector');
  const own = (catalog.data ?? []).filter((c) => c.source === 'workspace');
  const builtIn = (catalog.data ?? []).filter((c) => c.source === 'platform');
  const go = (key: string | undefined): void => {
    if (key === undefined) params.delete('connector');
    else params.set('connector', key);
    setParams(params);
  };
  if (draft !== undefined)
    return (
      <ConnectorEditor
        initial={draft}
        onSaved={(key) => {
          setDraft(undefined);
          go(key);
        }}
        onClose={() => {
          setDraft(undefined);
        }}
      />
    );
  const current = open !== null ? own.find((c) => c.definition.key === open) : undefined;
  if (open !== null && current)
    return (
      <ConnectorEditor
        key={`${current.definition.key}:${String(current.version)}`}
        initial={current.definition}
        version={current.version}
        onSaved={go}
        onClose={() => {
          go(undefined);
        }}
      />
    );
  return (
    <Section
      title="Connectors"
      actions={
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraft(blankConnector());
            }}
          >
            Write one
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setImporting(true);
            }}
          >
            Import an API
          </Button>
        </div>
      }
    >
      <p className="max-w-prose text-ink-muted">
        A connector describes a service once: what people enter to connect it, how it signs in, what it may do, and its actions and
        triggers. Import the service&apos;s API description (OpenAPI or Swagger) to start, then connect it under Connections.
      </p>
      {catalog.error ? <ErrorNote error={catalog.error} /> : null}
      {own.length === 0 && catalog.data ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-rule p-6">
          <Plug aria-hidden className="size-5 text-ink-muted" />
          <p className="font-medium">No connectors of your own yet</p>
          <p className="max-w-prose text-sm text-ink-muted">
            Most services publish an API description. Paste it or its address and pick the operations you need.
          </p>
        </div>
      ) : null}
      {catalog.isLoading ? (
        <Loading label="Loading services" className="grid gap-2 sm:grid-cols-2">
          <RowsSkeleton rows={6} lead="tile" className="rounded-lg border border-rule p-3" />
        </Loading>
      ) : null}
      {own.length > 0 ? <h3 className="text-sm font-medium text-ink-muted">Only in this workspace</h3> : null}
      <ul>
        {own.map((c) => (
          <li key={c.definition.key} className="border-b border-rule">
            <button
              type="button"
              className="flex w-full items-center gap-3 py-3 text-left hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => {
                go(c.definition.key);
              }}
            >
              <ModuleTile m={connectorLook(c.definition)} size="sm" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{c.definition.name}</span>
                <span className="truncate text-sm text-ink-muted">{c.definition.summary}</span>
              </span>
              <span className="hidden shrink-0 text-sm text-ink-muted sm:block">
                {c.definition.actions.length} {c.definition.actions.length === 1 ? 'action' : 'actions'}
                {c.definition.triggers.length > 0
                  ? `, ${String(c.definition.triggers.length)} ${c.definition.triggers.length === 1 ? 'trigger' : 'triggers'}`
                  : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {builtIn.length > 0 ? (
        <>
          <h3 className="pt-4 text-sm font-medium text-ink-muted">Included with EpochWeave</h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {builtIn.map((c) => (
              <li key={c.definition.key} className="flex items-center gap-3 rounded-lg border border-rule p-3">
                <ModuleTile m={connectorLook(c.definition)} size="sm" />
                <span className="min-w-0">
                  <span className="block font-medium">{c.definition.name}</span>
                  <span className="block truncate text-sm text-ink-muted">
                    {CATEGORY_LABEL[c.definition.category] ?? c.definition.category}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {importing ? (
        <ImportDialog
          onClose={() => {
            setImporting(false);
          }}
          onDraft={(d) => {
            setImporting(false);
            setDraft(d);
          }}
        />
      ) : null}
    </Section>
  );
}

/** Read an API description, pick its operations, and start a connector from them. */
function ImportDialog({ onClose, onDraft }: { onClose: () => void; onDraft: (d: Record<string, unknown>) => void }): ReactElement {
  const read = useWrite<{ text?: string; url?: string; select?: string[] }, Imported>('connectors.import');
  const [mode, setMode] = useState<'text' | 'url'>('url');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('https://');
  const [found, setFound] = useState<Imported>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const source = mode === 'url' ? { url } : { text };
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const by = new Map<string, Operation[]>();
    for (const o of found?.operations ?? []) {
      if (f !== '' && !`${o.name} ${o.path} ${o.tag ?? ''}`.toLowerCase().includes(f)) continue;
      const tag = o.tag ?? 'Other';
      by.set(tag, [...(by.get(tag) ?? []), o]);
    }
    return [...by.entries()];
  }, [found, filter]);
  const toggle = (keys: readonly string[], on: boolean): void => {
    const next = new Set(chosen);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    setChosen(next);
  };
  return (
    <SimpleDialog
      open
      wide
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={found ? `Pick what ${String(found.definition['name'])} should do` : 'Import an API description'}
      description={
        found ? 'Each operation becomes an action. You can change everything afterwards.' : 'OpenAPI 3 or Swagger 2, as JSON or YAML.'
      }
      actions={
        <>
          <Button
            variant="outline"
            onClick={
              found
                ? () => {
                    setFound(undefined);
                  }
                : onClose
            }
          >
            {found ? 'Back' : 'Cancel'}
          </Button>
          {found ? (
            <Button
              disabled={chosen.size === 0 || read.isPending}
              onClick={() => {
                read.mutate(
                  { ...source, select: [...chosen] },
                  {
                    onSuccess: (r) => {
                      onDraft(r.definition);
                    },
                  },
                );
              }}
            >
              Start the connector with {chosen.size} {chosen.size === 1 ? 'action' : 'actions'}
            </Button>
          ) : (
            <Button
              disabled={read.isPending || (mode === 'url' ? url.length < 12 : text.trim() === '')}
              onClick={() => {
                read.mutate(source, {
                  onSuccess: (r) => {
                    setFound(r);
                    setChosen(new Set(r.operations.slice(0, 300).map((o) => o.key)));
                  },
                });
              }}
            >
              Read it
            </Button>
          )}
        </>
      }
    >
      {!found ? (
        <Tabs
          value={mode}
          onValueChange={(v) => {
            setMode(v as 'text' | 'url');
          }}
        >
          <TabsList>
            <TabsTrigger value="url">From an address</TabsTrigger>
            <TabsTrigger value="text">Paste it</TabsTrigger>
          </TabsList>
          <TabsContent value="url" className="pt-3">
            <FormField label="Address of the description" hint="Often ends in openapi.json, swagger.json or openapi.yaml">
              {(p) => (
                <Input
                  {...p}
                  type="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                  }}
                />
              )}
            </FormField>
          </TabsContent>
          <TabsContent value="text" className="pt-3">
            <FormField label="The description">
              {(p) => (
                <Textarea
                  {...p}
                  rows={12}
                  className="font-mono text-xs"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                  }}
                />
              )}
            </FormField>
          </TabsContent>
        </Tabs>
      ) : (
        <div className="flex flex-col gap-3">
          {found.warnings.length > 0 ? (
            <ul className="rounded-md bg-attention-soft px-3 py-2 text-sm text-attention">
              {found.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Filter operations"
              placeholder="Filter operations"
              className="max-w-xs"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                toggle(
                  groups.flatMap(([, ops]) => ops.map((o) => o.key)),
                  true,
                );
              }}
            >
              Select all shown
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                toggle(
                  groups.flatMap(([, ops]) => ops.map((o) => o.key)),
                  false,
                );
              }}
            >
              Clear shown
            </Button>
            <span className="text-sm text-ink-muted">{chosen.size} chosen</span>
          </div>
          {groups.map(([tag, ops]) => (
            <fieldset key={tag} className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-ink-muted">{tag}</legend>
              {ops.map((o) => (
                <label key={o.key} className="flex items-center gap-2.5 py-0.5 text-sm">
                  <Checkbox
                    checked={chosen.has(o.key)}
                    onCheckedChange={(v) => {
                      toggle([o.key], v === true);
                    }}
                  />
                  <StatusBadge tone={o.kind === 'read' ? 'neutral' : 'thread'} className="w-16 justify-center font-mono text-[11px]">
                    {o.method}
                  </StatusBadge>
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  <span className="hidden truncate font-mono text-xs text-ink-muted md:block">{o.path}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      )}
      {read.error ? (
        <div className="pt-3">
          <ErrorNote error={read.error} />
        </div>
      ) : null}
    </SimpleDialog>
  );
}
