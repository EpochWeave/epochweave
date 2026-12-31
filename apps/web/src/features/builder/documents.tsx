import { cn, Button, FormField, Input, LedgerTable, OptionSelect, Spinner, Textarea, Loading, BoxSkeleton } from '@ew/ui/components';
import { tablesOf, type DocumentProps, type PrintedDocument, type PrintedTableProps, withArticle } from '@ew/shared/contracts';
import { ArrowDown, ArrowUp, FileDown, X, Plus } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { useApply } from '../../shared/metadata/apply';
import { useSettled } from '../../shared/ui/settled';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { changeProps, keyFromLabel, removeComponent } from '../../shared/metadata/changes';
import {
  columnChoices,
  detailChoices,
  MAX_COLUMNS,
  partyChoices,
  suggestDocument,
  tableChoices,
  totalChoices,
  type Choice,
} from '../../shared/metadata/documents';
import { flowStates, layerName, type DocumentInfo, type WorkspaceMeta } from '../../shared/metadata/metadata';
import type { RecordJson } from '../../shared/format/values';
import { Paper, type Region, PaperLoading } from './paper';
import { Part, Ticks } from './parts';
import { ProofSheet } from './proof-sheet';
import { recordTitle } from '../../shared/metadata/record-title';
import { useMakePdf } from '../../shared/workspace/make-pdf';

const NONE = 'none';
const MOST_TABLES = 5;

const tableKey = (t: Pick<PrintedTableProps, 'object' | 'via'>): string => `${t.object}|${t.via}`;
/** A table of these records with the columns they start with. */
function newTable(meta: WorkspaceMeta, key: string): PrintedTableProps {
  const [object = '', via = ''] = key.split('|');
  return {
    object,
    via,
    columns: columnChoices(meta, { object, via })
      .slice(0, MAX_COLUMNS)
      .map((c) => ({ field: c.value })),
  };
}

/** The documents of an object: what each prints, changed here and made on a record. */
export function Documents({ object }: { object: string }): ReactElement {
  const { meta } = useWorkspace();
  const [editing, setEditing] = useState<DocumentInfo | 'new'>();
  const documents = meta.documents(object);
  const roles = useRead<{ grants: { objects: Record<string, { hide?: readonly string[] }> } }[]>('roles.list').data ?? [];
  const hidden = new Set(
    roles.flatMap((r) => Object.entries(r.grants.objects).flatMap(([of, g]) => (g.hide ?? []).map((f) => `${of}.${f}`))),
  );
  return (
    <Section
      title="Documents"
      actions={
        <Button
          size="sm"
          onClick={() => {
            setEditing('new');
          }}
        >
          <Plus aria-hidden />
          New document
        </Button>
      }
    >
      <LedgerTable
        caption="Documents"
        rows={documents}
        rowKey={(d) => d.id}
        onOpen={setEditing}
        empty="No documents yet. A document prints a record as a PDF with your logo, such as a quote or a receipt."
        columns={[
          { key: 'name', label: 'Name', render: (d) => d.props.name },
          { key: 'from', label: 'From', render: (d) => layerName(d.definedBy) },
        ]}
      />
      {editing !== undefined ? (
        <DocumentEditor
          object={object}
          hidden={hidden}
          document={editing === 'new' ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
    </Section>
  );
}

type Printed = NonNullable<DocumentProps['totals']>[number];

function DocumentEditor({
  object,
  hidden,
  document,
  onClose,
}: {
  object: string;
  /** Fields that some role does not see, as "object.field". */
  hidden: ReadonlySet<string>;
  document: DocumentInfo | undefined;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const [d, setD] = useState<DocumentProps>(() => document?.props ?? suggestDocument(meta, object, hidden));
  const set = (patch: Partial<DocumentProps>): void => {
    setD((x) => ({ ...x, ...patch }));
  };
  const fromModule = document !== undefined && document.definedBy !== 'tenant';
  const flow = meta.flows(object)[0];
  const parties = partyChoices(meta, object);
  const party = parties.find((p) => p.value === d.party?.field);
  const kinds = tableChoices(meta, object);
  const tables = tablesOf(d);
  const setTables = ([lines, ...moreLines]: readonly PrintedTableProps[]): void => {
    set({ lines, moreLines: moreLines.length > 0 || fromModule ? moreLines : undefined });
  };
  // The name itself is always printed, so what goes under it is the rest.
  const underAddress = (target: string): Choice[] =>
    detailChoices(meta, target).filter((c) => !c.value.includes('.') && c.value !== meta.titleField(target)?.props.key);
  const props = useMemo(() => tidy(d), [d]);
  const [region, setRegion] = useState<Region>();
  const entering = (r: Region) => (): void => {
    setRegion(r);
  };
  const save = (): void => {
    if (document) {
      run(`Change document ${props.name}`, [changeProps(meta, document, props)], onClose);
      return;
    }
    const taken = new Set(meta.resolved.components.map((c) => c.id));
    const base = `document:custom.${object.replace('.', '_')}_${keyFromLabel(props.name) || 'document'}`;
    let id = base;
    for (let n = 2; taken.has(id); n += 1) id = `${base}${String(n)}`;
    run(`Add document ${props.name}`, [{ op: 'upsertEntry', entry: { op: 'define', id, type: 'document', props: { ...props } } }], onClose);
  };
  return (
    <ProofSheet
      title={document ? `Document: ${document.props.name}` : 'New document'}
      description="The page changes as you do. Your logo and business details come from Settings."
      proofName="Page"
      proof={<Page object={object} layout={props} region={region} />}
      onClose={onClose}
      footer={
        <>
          {document?.definedBy === 'tenant' ? (
            <Button
              variant="destructive"
              className="mr-auto"
              disabled={busy}
              onClick={() => {
                run(`Delete document ${document.props.name}`, [removeComponent(meta, document)], onClose);
              }}
            >
              Delete
            </Button>
          ) : null}
          <Button disabled={busy || d.name.trim() === ''} onClick={save}>
            {document ? 'Save document' : 'Add document'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2" onFocusCapture={entering('heading')} onPointerEnter={entering('heading')}>
        <FormField label="Name" hint="In menus, and at the top of the page">
          {(p) => (
            <Input
              {...p}
              value={d.name}
              onChange={(e) => {
                set({ name: e.target.value });
              }}
            />
          )}
        </FormField>
        <FormField label="Other heading" hint="Printed instead of the name">
          {(p) => (
            <Input
              {...p}
              value={d.heading ?? ''}
              onChange={(e) => {
                set({ heading: e.target.value });
              }}
            />
          )}
        </FormField>
      </div>
      {flow ? (
        <Part title="Offered in these stages" hint="None ticked: in every stage.">
          <Ticks
            choices={flowStates(flow).map((s) => ({ value: s.key, label: s.label }))}
            chosen={d.stages ?? []}
            onChange={(stages) => {
              set({ stages: stages.length > 0 ? stages : undefined });
            }}
          />
        </Part>
      ) : null}
      {parties.length > 0 ? (
        <Part title="Who it is for" onEnter={entering('party')}>
          <OptionSelect
            aria-label="Who it is for"
            value={d.party?.field ?? NONE}
            options={[...(fromModule && d.party ? [] : [{ value: NONE, label: 'Nobody' }]), ...parties]}
            onValueChange={(v) => {
              set({ party: v === NONE ? undefined : { field: v } });
            }}
          />
          {d.party && party ? (
            <Ticks
              choices={underAddress(party.target)}
              chosen={d.party.fields ?? []}
              most={6}
              onChange={(fields) => {
                set({ party: { ...d.party, field: party.value, fields } });
              }}
            />
          ) : null}
        </Part>
      ) : null}
      <Part title="Details" onEnter={entering('details')}>
        <PrintedFields
          what="detail"
          list={d.fields ?? []}
          choices={detailChoices(meta, object)}
          most={20}
          onChange={(fields) => {
            set({ fields });
          }}
        />
      </Part>
      {kinds.length > 0 ? (
        <Part
          title={tables.length > 1 ? 'Tables' : 'Table'}
          hint="With several, each has a heading, and one without rows is left out."
          onEnter={entering('table')}
        >
          {tables.map((t, i) => {
            const of = tables.length > 1 ? ` ${String(i + 1)}` : '';
            const change = (next: PrintedTableProps): void => {
              setTables(tables.map((x, at) => (at === i ? next : x)));
            };
            return (
              <div key={i} className={cn('flex flex-col gap-2', i > 0 && 'border-t border-rule pt-3')}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <OptionSelect
                      aria-label={`Table${of} of`}
                      value={tableKey(t)}
                      options={kinds}
                      onValueChange={(v) => {
                        change(newTable(meta, v));
                      }}
                    />
                  </div>
                  {fromModule && tables.length === 1 ? null : (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove table${of}`}
                      onClick={() => {
                        setTables(tables.filter((_, at) => at !== i));
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
                {tables.length > 1 ? (
                  <Input
                    aria-label={`Heading of table${of}`}
                    placeholder={meta.object(t.object)?.props.labelPlural}
                    maxLength={60}
                    value={t.heading ?? ''}
                    onChange={(e) => {
                      const { heading: _old, ...rest } = t;
                      change(e.target.value === '' ? rest : { ...rest, heading: e.target.value });
                    }}
                  />
                ) : null}
                <PrintedFields
                  what={`column${tables.length > 1 ? ` to table${of}` : ''}`}
                  list={t.columns}
                  choices={columnChoices(meta, t)}
                  most={8}
                  onChange={(columns) => {
                    change({ ...t, columns });
                  }}
                />
              </div>
            );
          })}
          {tables.length < MOST_TABLES ? (
            <div className="w-64">
              <OptionSelect
                key={tables.length}
                aria-label="Add a table"
                placeholder="Add a table"
                value={undefined}
                options={kinds}
                onValueChange={(v) => {
                  setTables([...tables, newTable(meta, v)]);
                }}
              />
            </div>
          ) : null}
        </Part>
      ) : null}
      <Part title="Totals" hint="Amounts stored in the record; the last one stands out." onEnter={entering('totals')}>
        <PrintedFields
          what="total"
          list={d.totals ?? []}
          choices={totalChoices(meta, object)}
          most={10}
          onChange={(totals) => {
            set({ totals });
          }}
        />
      </Part>
      <Part title="Text at the end" onEnter={entering('notes')}>
        {(d.notes ?? []).map((n, i) =>
          n.field === undefined ? (
            <div key={i} className="flex items-start gap-2">
              <Textarea
                aria-label={`Text ${String(i + 1)}`}
                value={n.text ?? ''}
                placeholder="Payment within 14 days."
                onChange={(e) => {
                  set({ notes: (d.notes ?? []).map((x, at) => (at === i ? { ...x, text: e.target.value } : x)) });
                }}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove text ${String(i + 1)}`}
                onClick={() => {
                  set({ notes: (d.notes ?? []).filter((_, at) => at !== i) });
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
          ) : (
            <p key={i} className="text-sm text-ink-muted">
              The record’s {meta.field(object, n.field)?.props.label ?? n.field}
            </p>
          ),
        )}
        {(d.notes ?? []).length < 5 ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              set({ notes: [...(d.notes ?? []), { text: '' }] });
            }}
          >
            Add text
          </Button>
        ) : null}
      </Part>
      <FormField label="Lines to sign" hint="One per line, up to three, such as “Received by”.">
        {(p) => (
          <Textarea
            {...p}
            onFocus={entering('signatures')}
            value={(d.signatures ?? []).join('\n')}
            onChange={(e) => {
              set({ signatures: e.target.value.split('\n').slice(0, 3) });
            }}
          />
        )}
      </FormField>
      <FormField label="At the bottom of every page">
        {(p) => (
          <Input
            {...p}
            onFocus={entering('footer')}
            value={d.footer ?? ''}
            onChange={(e) => {
              set({ footer: e.target.value });
            }}
          />
        )}
      </FormField>
      {error ? <ErrorNote error={error} /> : null}
      {confirm}
    </ProofSheet>
  );
}

const tidyTable = ({ heading, ...t }: PrintedTableProps): PrintedTableProps =>
  heading === undefined || heading.trim() === '' ? t : { ...t, heading: heading.trim() };

/** Blank parts are left out; lists stay, so that emptying one from a module counts. */
const tidy = (d: DocumentProps): DocumentProps => ({
  ...d,
  heading: d.heading?.trim() === '' ? undefined : d.heading,
  footer: d.footer?.trim() === '' ? undefined : d.footer,
  ...(d.lines ? { lines: tidyTable(d.lines) } : {}),
  ...(d.moreLines ? { moreLines: d.moreLines.map(tidyTable) } : {}),
  notes: (d.notes ?? []).filter((n) => n.field !== undefined || (n.text ?? '').trim() !== ''),
  signatures: (d.signatures ?? []).map((s) => s.trim()).filter(Boolean),
});

/** What the layout prints of a real record, a moment after each change, and the PDF of it. */
function Page({ object, layout, region }: { object: string; layout: DocumentProps; region: Region | undefined }): ReactElement {
  const { meta } = useWorkspace();
  const records = useRead<{ records: RecordJson[] }>('records.list', { object, limit: 50 });
  const logo = useRead<{ logo: string | null }>('workspace.logo').data?.logo ?? null;
  const [chosen, setChosen] = useState<string>();
  const { make, making } = useMakePdf();
  const list = records.data?.records ?? [];
  const id = chosen ?? list[0]?.id;
  const settled = useSettled(layout);
  const page = useRead<PrintedDocument>(
    'documents.page',
    { layout: settled, id },
    { enabled: id !== undefined && settled.name.trim() !== '', keepPrevious: true },
  );
  if (records.isLoading)
    return (
      <Loading label="Laying out the page" className="flex w-full max-w-[640px] flex-col gap-4">
        <BoxSkeleton className="h-8 w-64 rounded-lg opacity-60" />
        <PaperLoading />
      </Loading>
    );
  if (id === undefined)
    return (
      <p className="text-ink-muted">
        Add {withArticle(meta.object(object)?.props.labelSingular.toLowerCase() ?? 'record')} to see it printed here.
      </p>
    );
  return (
    <>
      <div className="flex w-full max-w-[640px] items-center gap-2">
        <div className="min-w-0 flex-1 sm:max-w-64">
          <OptionSelect
            aria-label="Record on the page"
            value={id}
            options={list.map((r) => ({ value: r.id, label: recordTitle(meta, r) }))}
            onValueChange={setChosen}
          />
        </div>
        <span className="flex-1" />
        <Button variant="outline" disabled={making} onClick={() => void make('documents.preview', { layout, id })}>
          {making ? <Spinner /> : <FileDown aria-hidden />}
          PDF
        </Button>
      </div>
      {page.error ? <ErrorNote error={page.error} /> : null}
      {page.data ? (
        <Paper page={page.data} logo={logo} active={region} />
      ) : page.isLoading ? (
        <Loading label="Laying out the page" className="w-full max-w-[640px]">
          <PaperLoading />
        </Loading>
      ) : null}
    </>
  );
}

/** Fields in the order they are printed, each with its own label if it needs one. */
function PrintedFields({
  what,
  list,
  choices,
  most,
  onChange,
}: {
  what: string;
  list: readonly Printed[];
  choices: readonly Choice[];
  most: number;
  onChange: (list: Printed[]) => void;
}): ReactElement {
  const labelOf = (field: string): string => choices.find((c) => c.value === field)?.label ?? field;
  const swap = (a: number, b: number): void => {
    const next = [...list];
    const [x, y] = [next[a], next[b]];
    if (!x || !y) return;
    next[a] = y;
    next[b] = x;
    onChange(next);
  };
  const left = choices.filter((c) => !list.some((f) => f.field === c.value));
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((f, i) => {
        const name = labelOf(f.field);
        return (
          <div key={f.field} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
            <span className="w-full shrink-0 truncate text-sm sm:w-28" title={name}>
              {name}
            </span>
            <Input
              className="min-w-0 flex-1"
              aria-label={`Printed label of ${name}`}
              placeholder={name.split(': ').at(-1)}
              maxLength={60}
              value={f.label ?? ''}
              onChange={(e) => {
                const label = e.target.value;
                onChange(list.map((x, at) => (at === i ? { field: x.field, ...(label !== '' ? { label } : {}) } : x)));
              }}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${name} up`}
              disabled={i === 0}
              onClick={() => {
                swap(i, i - 1);
              }}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${name} down`}
              disabled={i === list.length - 1}
              onClick={() => {
                swap(i, i + 1);
              }}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${name}`}
              onClick={() => {
                onChange(list.filter((_, at) => at !== i));
              }}
            >
              <X aria-hidden />
            </Button>
          </div>
        );
      })}
      {left.length > 0 && list.length < most ? (
        <div className="w-64">
          <OptionSelect
            key={list.length}
            aria-label={`Add a ${what}`}
            placeholder={`Add a ${what}`}
            value={undefined}
            options={left}
            onValueChange={(field) => {
              onChange([...list, { field }]);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
