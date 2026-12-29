import { Button, FormField, Input, Label, OptionSelect, Switch, ToggleGroup, ToggleGroupItem, cn } from '@ew/ui/components';
import { needTakes, sendFits, type FieldProps, type InterfaceManifest, type InterfaceNeed } from '@ew/shared/contracts';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { guessFields, guessSaves, guessYes, type Draft } from './domain/matching';

const NONE = '~';
const EMPTY = '~empty';

export function SidePanel({
  title,
  about,
  onClose,
  children,
}: {
  title: string;
  about: string;
  onClose: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <aside
      aria-label={title}
      className="min-h-0 overflow-y-auto border-rule bg-paper p-5 max-lg:max-h-[46dvh] max-lg:border-t lg:w-[22rem] lg:border-l"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <p className="mt-1 text-ink-muted">{about}</p>
      <div className="mt-5 flex flex-col gap-5">{children}</div>
    </aside>
  );
}

/** Which object the interface shows, where each thing it needs is kept, and where answers go. */
export function MatchPanel({
  manifest: m,
  draft,
  at,
  sample,
  onAt,
  onChange,
  onClose,
}: {
  manifest: InterfaceManifest;
  draft: Draft;
  at: string | undefined;
  /** A few values of a field, to tell it by. */
  sample: (field: string) => string;
  onAt: (need: string) => void;
  onChange: (d: Draft) => void;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const objects = meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }));
  const fields = draft.object !== undefined ? meta.fields(draft.object).map((f) => f.props) : [];
  const { saves } = draft;
  const kept = saves ? meta.fields(saves.object).map((f) => f.props) : [];

  const choose = (need: string, f: FieldProps | undefined): void => {
    const { [need]: _old, ...rest } = draft.fields;
    const n = m.needs[need];
    onChange({
      ...draft,
      fields: f && n ? { ...rest, [need]: { field: f.key, ...(n.type === 'state' ? { is: guessYes(n, f) } : {}) } } : rest,
    });
  };

  return (
    <SidePanel title="Match fields" about="Choose where each thing is kept here, or press it on the page." onClose={onClose}>
      <FormField label="Shows">
        {(c) => (
          <OptionSelect
            {...c}
            value={draft.object}
            placeholder="Choose what it shows"
            options={objects}
            onValueChange={(object) => {
              onChange({ ...draft, object, fields: guessFields(meta, m, object) });
            }}
          />
        )}
      </FormField>
      {draft.object !== undefined ? (
        <div className="flex flex-col gap-1.5">
          {Object.entries(m.needs).map(([k, need]) => (
            <Match
              key={k}
              need={need}
              value={draft.fields[k]}
              fields={fields.filter((f) => needTakes(need, f))}
              sample={sample}
              on={at === k}
              onFocus={() => {
                onAt(k);
              }}
              onField={(f) => {
                choose(k, f);
              }}
              onIs={(is) => {
                const now = draft.fields[k];
                if (now) onChange({ ...draft, fields: { ...draft.fields, [k]: { ...now, is } } });
              }}
            />
          ))}
        </div>
      ) : null}
      {m.sends ? (
        <section className="flex flex-col gap-4 border-t border-rule pt-5">
          <FormField label={`${m.sends.label} is saved in`}>
            {(c) => (
              <OptionSelect
                {...c}
                value={saves?.object ?? NONE}
                options={[{ value: NONE, label: 'Nowhere yet' }, ...objects]}
                onValueChange={(object) => {
                  const { saves: _old, ...rest } = draft;
                  onChange(object === NONE ? rest : { ...rest, saves: { object, fields: guessSaves(meta, m, object, draft.object) } });
                }}
              />
            )}
          </FormField>
          {saves
            ? Object.entries(m.sends.fields).map(([k, s]) => (
                <FormField key={k} label={s.label} layout="inline">
                  {(c) => (
                    <OptionSelect
                      {...c}
                      value={saves.fields[k] ?? NONE}
                      options={[
                        { value: NONE, label: 'Not kept' },
                        ...kept.filter((f) => sendFits(s.type, f)).map((f) => ({ value: f.key, label: f.label })),
                      ]}
                      onValueChange={(field) => {
                        const { [k]: _old, ...rest } = saves.fields;
                        onChange({ ...draft, saves: { ...saves, fields: field === NONE ? rest : { ...rest, [k]: field } } });
                      }}
                    />
                  )}
                </FormField>
              ))
            : null}
        </section>
      ) : null}
    </SidePanel>
  );
}

function Match({
  need,
  value,
  fields,
  sample,
  on,
  onFocus,
  onField,
  onIs,
}: {
  need: InterfaceNeed;
  value: { readonly field: string; readonly is?: string | undefined } | undefined;
  fields: readonly FieldProps[];
  sample: (field: string) => string;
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
      className={cn('-mx-2.5 flex flex-col gap-2 rounded-xl p-2.5 transition-colors', on && 'bg-attention-soft')}
    >
      <FormField
        label={need.label}
        hint={field ? (need.type === 'state' ? undefined : sample(field.key) || undefined) : need.hint}
        error={missing ? (fields.length === 0 ? `No field here can hold a ${need.type}` : 'Choose a field') : undefined}
      >
        {(c) => (
          <OptionSelect
            {...c}
            value={field?.key ?? (need.optional === true ? NONE : undefined)}
            placeholder="Not matched"
            options={[
              ...(need.optional === true ? [{ value: NONE, label: 'Leave out' }] : []),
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
export function CustomisePanel({
  manifest: m,
  name,
  draft,
  onName,
  onChange,
  onClose,
}: {
  manifest: InterfaceManifest;
  name: string;
  draft: Draft;
  onName: (name: string) => void;
  onChange: (d: Draft) => void;
  onClose: () => void;
}): ReactElement {
  const set = (k: string, v: string | boolean): void => {
    onChange({ ...draft, options: { ...draft.options, [k]: v } });
  };
  return (
    <SidePanel title="Customise" about="Its colour follows your workspace’s." onClose={onClose}>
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
      {Object.entries(m.options).map(([k, o]) => {
        const v = draft.options[k] ?? o.start;
        if (o.kind === 'switch')
          return (
            <Label key={k} className="flex items-center justify-between gap-3 font-medium">
              {o.label}
              <Switch
                checked={v === true}
                onCheckedChange={(on) => {
                  set(k, on);
                }}
              />
            </Label>
          );
        return (
          <FormField key={k} label={o.label}>
            {(c) =>
              o.kind === 'words' ? (
                <Input
                  {...c}
                  value={String(v)}
                  maxLength={200}
                  onChange={(e) => {
                    set(k, e.target.value);
                  }}
                />
              ) : (
                <ToggleGroup
                  id={c.id}
                  type="single"
                  variant="outline"
                  aria-label={o.label}
                  className="w-full"
                  value={String(v)}
                  onValueChange={(q) => {
                    if (q) set(k, q);
                  }}
                >
                  {Object.entries(o.choices).map(([q, label]) => (
                    <ToggleGroupItem key={q} value={q} className="flex-1">
                      {label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )
            }
          </FormField>
        );
      })}
    </SidePanel>
  );
}
