import {
  Button,
  FormField,
  Input,
  Label,
  OptionSelect,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from '@ew/ui/components';
import {
  lineTakes,
  needTakes,
  sendFits,
  type FieldProps,
  type InterfaceManifest,
  type InterfaceNeed,
  type InterfaceOption,
  type InterfaceUse,
} from '@ew/shared/contracts';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useWorkspace } from '../../shared/workspace/workspace';
import { guessYes, keptIn, LINE_NAMES, LINE_ORDER, rematch, showing, type Draft, keepsIn } from './domain/matching';
import { Rules } from './rules';

const NONE = '~';
const EMPTY = '~empty';
const TABS = { data: 'Data', look: 'Look', logic: 'Logic' } as const;
export type EditorTab = keyof typeof TABS;

export interface EditorProps {
  readonly manifest: InterfaceManifest;
  readonly draft: Draft;
  readonly name: string;
  /** The need that is being matched, when one was pressed on the page. */
  readonly at: string | undefined;
  /** One record as an example: its id, name and values as text. */
  readonly example: { readonly id: string; readonly name: string; readonly said: (field: string) => string } | undefined;
  readonly tab: EditorTab;
  readonly onTab: (t: EditorTab) => void;
  readonly onAt: (need: string) => void;
  readonly onName: (name: string) => void;
  readonly onChange: (d: Draft) => void;
  readonly onClose: () => void;
}

/** Everything a workspace decides about the screen: what it shows, how it looks and what it does. */
export function Editor(p: EditorProps): ReactElement {
  return (
    <aside
      aria-label="Edit this screen"
      className="flex min-h-0 flex-col border-rule bg-paper max-lg:h-[52dvh] max-lg:shrink-0 max-lg:border-t lg:w-[23rem] lg:border-l"
    >
      <Tabs
        value={p.tab}
        onValueChange={(v) => {
          const tab = (Object.keys(TABS) as EditorTab[]).find((t) => t === v);
          if (tab) p.onTab(tab);
        }}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="flex items-center justify-between gap-2 border-b border-rule pr-2 pl-3">
          <TabsList variant="line" aria-label="Edit" className="!h-12 p-0">
            {(Object.keys(TABS) as EditorTab[])
              .filter((t) => t !== 'logic' || p.manifest.rules)
              .map((t) => (
                <TabsTrigger key={t} value={t} className="h-12 px-3 text-[15px]">
                  {TABS[t]}
                </TabsTrigger>
              ))}
          </TabsList>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={p.onClose}>
            <X aria-hidden />
          </Button>
        </div>
        <TabsContent value="data" className="min-h-0 overflow-y-auto p-5">
          <Data {...p} />
        </TabsContent>
        <TabsContent value="look" className="min-h-0 overflow-y-auto p-5">
          <Look {...p} />
        </TabsContent>
        <TabsContent value="logic" className="min-h-0 overflow-y-auto p-5">
          <Rules manifest={p.manifest} draft={p.draft} onChange={p.onChange} />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function Data(p: EditorProps): ReactElement {
  const { manifest: m, draft, at, example, onAt, onChange } = p;
  const { id: ws, meta } = useWorkspace();
  const objects = meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }));
  const fields = draft.object !== undefined ? meta.fields(draft.object).map((f) => f.props) : [];
  const used = new Map(Object.entries(draft.fields).map(([k, v]) => [v.field, m.needs[k]?.label ?? '']));
  const free = fields.filter((f) => !used.has(f.key) && !['image', 'file', 'json', 'relation'].includes(f.type));
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <FormField label="Shows">
          {(c) => (
            <OptionSelect
              {...c}
              value={draft.object}
              placeholder="Choose what it shows"
              options={objects}
              onValueChange={(object) => {
                onChange(showing(meta, m, draft, object));
              }}
            />
          )}
        </FormField>
        {draft.object !== undefined ? (
          <div className="flex flex-col gap-1">
            <p className="mb-1 text-ink-muted">Choose which field goes where, or press a part on the page.</p>
            {Object.entries(m.needs).map(([k, need]) => (
              <Match
                key={k}
                need={need}
                value={draft.fields[k]}
                fields={fields.filter((f) => needTakes(need, f))}
                on={at === k}
                onFocus={() => {
                  onAt(k);
                }}
                onField={(f) => {
                  onChange(rematch(draft, k, f && { field: f.key, ...(need.type === 'state' ? { is: guessYes(need, f) } : {}) }));
                }}
                onIs={(is) => {
                  const now = draft.fields[k];
                  if (now) onChange({ ...draft, fields: { ...draft.fields, [k]: { ...now, is } } });
                }}
              />
            ))}
          </div>
        ) : null}
      </section>
      {free.length > 0 ? (
        <section>
          <h3 className="font-semibold">Also show</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {free.map((f) => {
              const on = draft.extra.includes(f.key);
              return (
                <Button
                  key={f.key}
                  size="sm"
                  variant={on ? 'default' : 'outline'}
                  aria-pressed={on}
                  onClick={() => {
                    onChange({ ...draft, extra: on ? draft.extra.filter((x) => x !== f.key) : [...draft.extra, f.key] });
                  }}
                >
                  {f.label}
                </Button>
              );
            })}
          </div>
        </section>
      ) : null}
      {m.sends ? <Kept {...p} label={m.sends.label} /> : null}
      {example && draft.object !== undefined ? (
        <section className="border-t border-rule pt-5">
          <h3 className="flex items-baseline justify-between gap-3 font-semibold">
            {example.name}
            <Link to={`/w/${ws}/o/${draft.object}/${example.id}`} className="text-sm font-medium text-thread hover:underline">
              Open the record
            </Link>
          </h3>
          <dl className="mt-2 divide-y divide-hairline">
            {fields.map((f) => (
              <div key={f.key} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-3 py-2">
                <dt>
                  {f.label}
                  {used.has(f.key) || draft.extra.includes(f.key) ? (
                    <span className="block text-sm text-thread">{used.get(f.key) ?? 'Also shown'}</span>
                  ) : null}
                </dt>
                <dd className="truncate text-ink-muted">{example.said(f.key) || 'Empty'}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}

/** Where what people send is saved: the object, a field for each answer, and records for the lines of an order. */
function Kept({ manifest: m, draft, label, onChange }: EditorProps & { readonly label: string }): ReactElement {
  const { meta } = useWorkspace();
  const objects = meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }));
  const { saves } = draft;
  const fieldsOf = (object: string | undefined): FieldProps[] => (object === undefined ? [] : meta.fields(object).map((f) => f.props));
  const into = saves ? keepsIn(meta, saves.object) : [];
  const put = (next: NonNullable<InterfaceUse['saves']>): void => {
    onChange({ ...draft, saves: next });
  };
  const lines = saves?.lines;
  const lineObjects = meta.objects().filter((o) => fieldsOf(o.props.key).some((f) => f.type === 'relation' && f.target === saves?.object));
  return (
    <section className="flex flex-col gap-3 border-t border-rule pt-5">
      <FormField label={`${label} is saved in`}>
        {(c) => (
          <OptionSelect
            {...c}
            value={saves?.object ?? NONE}
            options={[{ value: NONE, label: 'Nowhere yet' }, ...objects]}
            onValueChange={(object) => {
              const { saves: _old, ...rest } = draft;
              onChange(object === NONE ? rest : { ...rest, saves: keptIn(meta, m, object, draft.object) });
            }}
          />
        )}
      </FormField>
      {saves
        ? Object.entries(m.sends?.fields ?? {}).map(([k, s]) => (
            <Pick
              key={k}
              label={s.label}
              value={saves.fields[k]}
              fields={into.filter((f) => sendFits(s.type, f))}
              onPick={(key) => {
                const { [k]: _old, ...rest } = saves.fields;
                put({ ...saves, fields: key === undefined ? rest : { ...rest, [k]: key } });
              }}
            />
          ))
        : null}
      {saves && m.sends?.order && (lineObjects.length > 0 || lines) ? (
        <>
          <FormField label="Each item is also saved in" className="mt-2">
            {(c) => (
              <OptionSelect
                {...c}
                value={lines?.object ?? NONE}
                options={[
                  { value: NONE, label: 'Nowhere' },
                  ...lineObjects.map((o) => ({ value: o.props.key, label: o.props.labelPlural })),
                ]}
                onValueChange={(object) => {
                  const { lines: _old, ...rest } = saves;
                  const parent = fieldsOf(object).find((f) => f.type === 'relation' && f.target === saves.object);
                  put(parent ? { ...rest, lines: { object, parent: parent.key, fields: {} } } : rest);
                }}
              />
            )}
          </FormField>
          {lines
            ? LINE_ORDER.map((part) => (
                <Pick
                  key={part}
                  label={LINE_NAMES[part]}
                  value={lines.fields[part]}
                  fields={keepsIn(meta, lines.object).filter((f) => f.key !== lines.parent && lineTakes(part, f))}
                  onPick={(key) => {
                    const { [part]: _old, ...rest } = lines.fields;
                    put({ ...saves, lines: { ...lines, fields: key === undefined ? rest : { ...rest, [part]: key } } });
                  }}
                />
              ))
            : null}
        </>
      ) : null}
    </section>
  );
}

function Pick({
  label,
  value,
  fields,
  onPick,
}: {
  label: string;
  value: string | undefined;
  fields: readonly FieldProps[];
  onPick: (key: string | undefined) => void;
}): ReactElement {
  return (
    <FormField label={label} layout="inline">
      {(c) => (
        <OptionSelect
          {...c}
          value={value ?? NONE}
          options={[{ value: NONE, label: 'Not kept' }, ...fields.map((f) => ({ value: f.key, label: f.label }))]}
          onValueChange={(v) => {
            onPick(v === NONE ? undefined : v);
          }}
        />
      )}
    </FormField>
  );
}

function Match({
  need,
  value,
  fields,
  on,
  onFocus,
  onField,
  onIs,
}: {
  need: InterfaceNeed;
  value: { readonly field: string; readonly is?: string | undefined } | undefined;
  fields: readonly FieldProps[];
  on: boolean;
  onFocus: () => void;
  onField: (f: FieldProps | undefined) => void;
  onIs: (is: string) => void;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  const field = fields.find((f) => f.key === value?.field);
  const missing = field === undefined && need.optional !== true;
  const values =
    field?.type === 'boolean'
      ? [
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]
      : [...(field?.options ?? []).map((o) => ({ value: o.id, label: o.label })), { value: EMPTY, label: 'Empty' }];
  return (
    <div
      ref={ref}
      onFocusCapture={onFocus}
      className={cn('-mx-2 flex flex-col gap-2 rounded-lg px-2 py-1.5 transition-colors', on && 'bg-attention-soft')}
    >
      <FormField
        label={need.label}
        layout="inline"
        error={missing ? (fields.length === 0 ? `No field here can hold a ${need.type}` : 'Choose a field') : undefined}
      >
        {(c) => (
          <OptionSelect
            {...c}
            value={field?.key ?? (need.optional === true ? NONE : undefined)}
            placeholder="Not matched"
            options={[
              ...(need.optional === true ? [{ value: NONE, label: fields.length === 0 ? 'No such field' : 'Leave out' }] : []),
              ...fields.map((f) => ({ value: f.key, label: f.label })),
            ]}
            onValueChange={(k) => {
              onField(fields.find((f) => f.key === k));
            }}
          />
        )}
      </FormField>
      {field && need.type === 'state' ? (
        <FormField label="when it is" layout="inline">
          {(c) => (
            <OptionSelect
              {...c}
              value={value?.is === '' ? EMPTY : value?.is}
              options={values}
              onValueChange={(v) => {
                onIs(v === EMPTY ? '' : v);
              }}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
}

/** The choices the interface offers, as its package names them. */
function Look({ manifest: m, draft, name, onName, onChange }: EditorProps): ReactElement {
  return (
    <div className="flex flex-col gap-5">
      {Object.entries(m.options).map(([k, o]) => (
        <Choice
          key={k}
          option={o}
          value={draft.options[k] ?? o.start}
          onSet={(v) => {
            onChange({ ...draft, options: { ...draft.options, [k]: v } });
          }}
        />
      ))}
      <FormField label="Name in the sidebar">
        {(c) => (
          <Input
            {...c}
            value={name}
            maxLength={120}
            onChange={(e) => {
              onName(e.target.value);
            }}
          />
        )}
      </FormField>
      <p className="text-ink-muted">The colour follows your workspace’s.</p>
    </div>
  );
}

function Choice({
  option: o,
  value,
  onSet,
}: {
  option: InterfaceOption;
  value: string | boolean;
  onSet: (v: string | boolean) => void;
}): ReactElement {
  if (o.kind === 'switch')
    return (
      <Label className="flex items-center justify-between gap-3 text-base">
        {o.label}
        <Switch checked={value === true} onCheckedChange={onSet} />
      </Label>
    );
  if (o.kind === 'choice' && o.drawn)
    return (
      <div className="flex flex-col gap-2">
        <span className="font-medium">{o.label}</span>
        <div role="group" aria-label={o.label} className="grid grid-cols-3 gap-2">
          {Object.entries(o.choices).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={value === k}
              onClick={() => {
                onSet(k);
              }}
              className={cn(
                'flex h-24 flex-col justify-between rounded-xl border p-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                value === k ? 'border-primary bg-thread-soft text-thread' : 'border-rule hover:border-rule-strong',
              )}
            >
              <span className="flex h-10 items-center">
                <Drawn as={o.drawn?.[k] ?? 'rows'} />
              </span>
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <FormField label={o.label} {...(o.kind === 'list' ? { hint: 'With a comma between them' } : {})}>
      {(c) =>
        o.kind === 'choice' ? (
          <ToggleGroup
            id={c.id}
            type="single"
            variant="outline"
            aria-label={o.label}
            className="w-full"
            value={String(value)}
            onValueChange={(v) => {
              if (v) onSet(v);
            }}
          >
            {Object.entries(o.choices).map(([k, label]) => (
              <ToggleGroupItem
                key={k}
                value={k}
                className="flex-1 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-ink"
              >
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : (
          <Input
            {...c}
            value={String(value)}
            maxLength={200}
            onChange={(e) => {
              onSet(e.target.value);
            }}
          />
        )
      }
    </FormField>
  );
}

const Bar = ({ className }: { className: string }): ReactElement => (
  <span className={cn('block rounded-[2px] bg-current opacity-35', className)} />
);
/** A small picture of a layout. */
function Drawn({ as }: { as: 'grid' | 'names' | 'rows' | 'split' }): ReactElement {
  if (as === 'grid' || as === 'names')
    return (
      <span aria-hidden className="grid w-full grid-cols-3 gap-1">
        {Array.from({ length: 6 }, (_, i) => (
          <Bar key={i} className={as === 'grid' ? 'h-4' : 'h-2'} />
        ))}
      </span>
    );
  const rows = (
    <span className="flex w-full flex-col gap-1">
      {[0, 1, 2, 3].map((i) => (
        <Bar key={i} className="h-1.5" />
      ))}
    </span>
  );
  if (as === 'rows')
    return (
      <span aria-hidden className="w-full">
        {rows}
      </span>
    );
  return (
    <span aria-hidden className="grid w-full grid-cols-[1fr_2fr] gap-1">
      {rows}
      <Bar className="h-full" />
    </span>
  );
}
