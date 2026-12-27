import {
  Button,
  Checkbox,
  FormField,
  Input,
  LedgerTable,
  OptionSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@ew/ui/components';
import type { DocumentProps } from '@ew/shared/contracts';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useApply } from '../../app/apply';
import { ErrorNote, Section } from '../../app/ui';
import { useRead, useWorkspace } from '../../app/workspace';
import { changeProps, keyFromLabel, removeComponent } from '../../domain/changes';
import { columnChoices, detailChoices, partyChoices, suggestDocument, totalChoices, type Choice } from '../../domain/documents';
import { flowStates, layerName, type DocumentInfo } from '../../domain/metadata';
import type { RecordJson } from '../../domain/values';
import { useMakePdf } from '../record/documents';
import { recordTitle } from '../records';

const NONE = 'none';

/** The documents of an object: what each prints, changed here and made on a record. */
export function Documents({ object }: { object: string }): ReactElement {
  const { meta } = useWorkspace();
  const [editing, setEditing] = useState<DocumentInfo | 'new'>();
  const documents = meta.documents(object);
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
  document,
  onClose,
}: {
  object: string;
  document: DocumentInfo | undefined;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const [d, setD] = useState<DocumentProps>(() => document?.props ?? suggestDocument(meta, object));
  const set = (patch: Partial<DocumentProps>): void => {
    setD((x) => ({ ...x, ...patch }));
  };
  const fromModule = document !== undefined && document.definedBy !== 'tenant';
  const flow = meta.flows(object)[0];
  const parties = partyChoices(meta, object);
  const party = parties.find((p) => p.value === d.party?.field);
  const kids = meta.children(object);
  // The name itself is always printed, so what goes under it is the rest.
  const underAddress = (target: string): Choice[] =>
    detailChoices(meta, target).filter((c) => !c.value.includes('.') && c.value !== meta.titleField(target)?.props.key);
  // Blank parts are left out; lists stay, so that emptying one from a module counts.
  const tidy = (): DocumentProps => ({
    ...d,
    heading: d.heading?.trim() === '' ? undefined : d.heading,
    footer: d.footer?.trim() === '' ? undefined : d.footer,
    notes: (d.notes ?? []).filter((n) => n.field !== undefined || (n.text ?? '').trim() !== ''),
    signatures: (d.signatures ?? []).map((s) => s.trim()).filter(Boolean),
  });
  const save = (): void => {
    const props = tidy();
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
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b border-hairline px-6 py-4">
          <SheetTitle>{document ? `Document: ${document.props.name}` : 'New document'}</SheetTitle>
          <SheetDescription>
            Your logo, business details and the record’s number are always at the top. They come from Settings.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
          <div className="grid gap-4 sm:grid-cols-2">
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
            <Part title="Who it is for">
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
          <Part title="Details">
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
          {kids.length > 0 ? (
            <Part title="Table">
              <OptionSelect
                aria-label="Table of"
                value={d.lines ? `${d.lines.object}|${d.lines.via}` : NONE}
                options={[
                  ...(fromModule && d.lines ? [] : [{ value: NONE, label: 'No table' }]),
                  ...kids.map((k) => ({ value: `${k.object.props.key}|${k.via.props.key}`, label: k.object.props.labelPlural })),
                ]}
                onValueChange={(v) => {
                  const kid = kids.find((k) => `${k.object.props.key}|${k.via.props.key}` === v);
                  const lines = kid && { object: kid.object.props.key, via: kid.via.props.key };
                  set({
                    lines: lines && {
                      ...lines,
                      columns: columnChoices(meta, lines)
                        .slice(0, 5)
                        .map((c) => ({ field: c.value })),
                    },
                  });
                }}
              />
              {d.lines ? (
                <PrintedFields
                  what="column"
                  list={d.lines.columns}
                  choices={columnChoices(meta, d.lines)}
                  most={8}
                  onChange={(columns) => {
                    if (d.lines) set({ lines: { ...d.lines, columns } });
                  }}
                />
              ) : null}
            </Part>
          ) : null}
          <Part title="Totals" hint="Amounts stored in the record; the last one stands out.">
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
          <Part title="Text at the end">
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
                value={d.footer ?? ''}
                onChange={(e) => {
                  set({ footer: e.target.value });
                }}
              />
            )}
          </FormField>
          {error ? <ErrorNote error={error} /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-6 py-3.5">
          <Preview object={object} layout={tidy} />
          <span className="flex-1" />
          {document?.definedBy === 'tenant' ? (
            <Button
              variant="destructive"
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
        </div>
        {confirm}
      </SheetContent>
    </Sheet>
  );
}

/** Try the layout on a record before saving it. */
function Preview({ object, layout }: { object: string; layout: () => DocumentProps }): ReactElement {
  const { meta } = useWorkspace();
  const records = useRead<{ records: RecordJson[] }>('records.list', { object, limit: 50 });
  const [chosen, setChosen] = useState<string>();
  const { make, making } = useMakePdf();
  const list = records.data?.records ?? [];
  const id = chosen ?? list[0]?.id;
  if (id === undefined)
    return <p className="text-sm text-ink-muted">Add a {meta.object(object)?.props.labelSingular.toLowerCase()} to preview this.</p>;
  return (
    <>
      <div className="w-44">
        <OptionSelect
          aria-label="Record to preview with"
          value={id}
          options={list.map((r) => ({ value: r.id, label: recordTitle(meta, r) }))}
          onValueChange={setChosen}
        />
      </div>
      <Button variant="outline" disabled={making} onClick={() => void make('documents.preview', { layout: layout(), id })}>
        Preview
      </Button>
    </>
  );
}

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }): ReactElement {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 font-medium">{title}</legend>
      {hint !== undefined ? <p className="-mt-1 text-xs text-ink-muted">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

function Ticks({
  choices,
  chosen,
  most = Infinity,
  onChange,
}: {
  choices: readonly Choice[];
  chosen: readonly string[];
  most?: number;
  onChange: (chosen: string[]) => void;
}): ReactElement {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {choices.map((c) => {
        const on = chosen.includes(c.value);
        return (
          <label key={c.value} className="inline-flex items-center gap-1.5 text-sm">
            <Checkbox
              checked={on}
              disabled={!on && chosen.length >= most}
              onCheckedChange={(v) => {
                onChange(v === true ? [...chosen, c.value] : chosen.filter((x) => x !== c.value));
              }}
            />
            {c.label}
          </label>
        );
      })}
    </div>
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
          <div key={f.field} className="flex items-center gap-1.5">
            <span className="w-36 shrink-0 truncate text-sm" title={name}>
              {name}
            </span>
            <Input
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
