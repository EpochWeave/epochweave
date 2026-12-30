import { Checkbox, FormField, Input, OptionSelect } from '@ew/ui/components';
import type { FieldProps, FieldType } from '@ew/shared/contracts';
import type { ReactElement, ReactNode } from 'react';
import { flowStates, type WorkspaceMeta } from '../../shared/metadata/metadata';
import { useWorkspace } from '../../shared/workspace/workspace';

/** The settings of a field beyond its name and kind: what it starts with, where it comes from, how it is numbered. */
export type More = Pick<
  Partial<FieldProps>,
  'unique' | 'plain' | 'defaultValue' | 'sequence' | 'fillFrom' | 'parent' | 'editableWhenLocked' | 'convert'
>;

const NONE = '__none__';
const NUMBERED: ReadonlySet<FieldType> = new Set(['text']);
const UNIQUE: ReadonlySet<FieldType> = new Set(['text', 'email', 'phone', 'url', 'integer']);
const TYPED: ReadonlySet<FieldType> = new Set(['text', 'longText', 'email', 'phone', 'url', 'integer', 'decimal']);

export const readMore = (p: FieldProps | undefined): More => ({
  ...(p?.unique !== undefined ? { unique: p.unique } : {}),
  ...(p?.plain !== undefined ? { plain: p.plain } : {}),
  ...(p?.defaultValue !== undefined ? { defaultValue: p.defaultValue } : {}),
  ...(p?.sequence !== undefined ? { sequence: p.sequence } : {}),
  ...(p?.fillFrom !== undefined ? { fillFrom: p.fillFrom } : {}),
  ...(p?.parent !== undefined ? { parent: p.parent } : {}),
  ...(p?.editableWhenLocked !== undefined ? { editableWhenLocked: p.editableWhenLocked } : {}),
  ...(p?.convert !== undefined ? { convert: p.convert } : {}),
});

/** Every one of these settings as it is to be saved: undefined takes one off again. */
export function moreProps(more: More, was: FieldProps | undefined): Record<keyof More, unknown> {
  // A module's own yes can only be turned into a no, not taken away.
  const yes = (k: 'unique' | 'plain' | 'parent' | 'editableWhenLocked'): boolean | undefined =>
    more[k] === true ? true : was?.[k] === true ? false : undefined;
  return {
    unique: yes('unique'),
    plain: yes('plain'),
    parent: yes('parent'),
    editableWhenLocked: yes('editableWhenLocked'),
    defaultValue: more.defaultValue === '' ? undefined : more.defaultValue,
    sequence: more.sequence,
    fillFrom: more.fillFrom,
    convert: more.convert,
  };
}

/** Fields of linked records that this one could be copied from: "Room: Rate" for "room.rate". */
function sources(meta: WorkspaceMeta, object: string, type: FieldType, own: string): { value: string; label: string }[] {
  return meta.allFields(object).flatMap((link) => {
    const { target } = link.props;
    if (link.props.type !== 'relation' || target === undefined) return [];
    return meta
      .allFields(target)
      .filter((f) => f.props.type === type && `${object}.${own}` !== `${target}.${f.props.key}`)
      .map((f) => ({ value: `${link.props.key}.${f.props.key}`, label: `${link.props.label}: ${f.props.label}` }));
  });
}

/** What the first number will look like: INV-{YYYY}-{####} as INV-2026-0001. */
export function firstNumber(pattern: string, now = new Date()): string {
  const year = String(now.getFullYear());
  return pattern
    .replace(/\{YYYY\}/g, year)
    .replace(/\{YY\}/g, year.slice(2))
    .replace(/\{MM\}/g, String(now.getMonth() + 1).padStart(2, '0'))
    .replace(/\{(#{1,10})\}/g, (_, digits: string) => '1'.padStart(digits.length, '0'));
}

export const numberProblem = (pattern: string): string | undefined =>
  (pattern.match(/\{#{1,10}\}/g) ?? []).length === 1 ? undefined : 'Write the number once, as {####}: one # for each digit';

function Tick({
  checked,
  disabled,
  onChange,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-2">
      <Checkbox
        className="mt-0.5"
        disabled={disabled}
        checked={checked}
        onCheckedChange={(v) => {
          onChange(v === true);
        }}
      />
      <span>{children}</span>
    </label>
  );
}

export function FieldMore({
  object,
  fieldKey,
  type,
  target,
  options,
  more,
  locked,
  onChange,
}: {
  object: string;
  fieldKey: string;
  type: FieldType;
  /** relation: what it links to. */
  target: string | undefined;
  options: readonly { id: string; label: string }[];
  more: More;
  locked: (prop: string) => boolean;
  onChange: (more: More) => void;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const from = sources(meta, object, type, fieldKey);
  const states = meta.flows(object).flatMap((f) => flowStates(f));
  const locks = meta.flows(object).some((f) => Object.values(f.props.states).some((s) => s.lock === true));
  const one = meta.object(object)?.props.labelSingular.toLowerCase() ?? 'record';
  const whole = target === undefined ? undefined : meta.object(target)?.props.labelSingular.toLowerCase();
  const set = (patch: More): void => {
    onChange({ ...more, ...patch });
  };
  const without = (k: keyof More): More => Object.fromEntries(Object.entries(more).filter(([x]) => x !== k));
  const seq = more.sequence;
  const wrong = seq ? numberProblem(seq.pattern) : undefined;
  const text = typeof more.defaultValue === 'string' || typeof more.defaultValue === 'number' ? String(more.defaultValue) : '';
  const starts = !seq && more.fillFrom === undefined;
  return (
    <div className="flex flex-col gap-4">
      {from.length > 0 && !seq ? (
        <FormField
          label="Copied from a linked record"
          hint="Filled in when the link is chosen and the field is left empty. It stays as it was when the other record changes. Records that have it empty now are filled in too."
        >
          {(p) => (
            <OptionSelect
              {...p}
              disabled={locked('fillFrom')}
              value={more.fillFrom ?? NONE}
              options={[{ value: NONE, label: 'Not copied' }, ...from]}
              onValueChange={(v) => {
                onChange(v === NONE ? without('fillFrom') : { ...more, fillFrom: v });
              }}
            />
          )}
        </FormField>
      ) : null}
      {NUMBERED.has(type) && more.fillFrom === undefined ? (
        <>
          <Tick
            checked={seq !== undefined}
            disabled={locked('sequence')}
            onChange={(on) => {
              onChange(on ? { ...without('defaultValue'), sequence: { pattern: 'NO-{YYYY}-{####}', on: 'create' } } : without('sequence'));
            }}
          >
            Number it, one after another
            <span className="block text-sm text-ink-muted">The platform fills it in, with no gaps and no number given twice.</span>
          </Tick>
          {seq ? (
            <div className="grid gap-4 pl-6 sm:grid-cols-2">
              <FormField
                label="What it looks like"
                hint={wrong ?? `The first is ${firstNumber(seq.pattern)}. {YYYY}, {YY} and {MM} are the date; {####} is the number.`}
                {...(wrong !== undefined ? { error: wrong } : {})}
              >
                {(p) => (
                  <Input
                    {...p}
                    value={seq.pattern}
                    onChange={(e) => {
                      set({ sequence: { ...seq, pattern: e.target.value } });
                    }}
                  />
                )}
              </FormField>
              <FormField label="Given">
                {(p) => (
                  <OptionSelect
                    {...p}
                    value={seq.on}
                    options={[
                      { value: 'create', label: `When the ${one} is made` },
                      ...states.map((s) => ({ value: s.key, label: `When it is first ${s.label.toLowerCase()}` })),
                    ]}
                    onValueChange={(on) => {
                      set({ sequence: { ...seq, on } });
                    }}
                  />
                )}
              </FormField>
            </div>
          ) : null}
        </>
      ) : null}
      {starts && TYPED.has(type) ? (
        <FormField label="Starts as" hint="What a new record has in it, to be changed or left.">
          {(p) => (
            <Input
              {...p}
              disabled={locked('defaultValue')}
              value={text}
              onChange={(e) => {
                const v = e.target.value;
                set({ defaultValue: type === 'integer' && /^-?\d+$/.test(v) ? Number(v) : v });
              }}
            />
          )}
        </FormField>
      ) : null}
      {starts && type === 'select' && options.length > 0 ? (
        <FormField label="Starts as">
          {(p) => (
            <OptionSelect
              {...p}
              disabled={locked('defaultValue')}
              value={text === '' ? NONE : text}
              options={[{ value: NONE, label: 'Nothing chosen' }, ...options.map((o) => ({ value: o.id, label: o.label }))]}
              onValueChange={(v) => {
                onChange(v === NONE ? without('defaultValue') : { ...more, defaultValue: v });
              }}
            />
          )}
        </FormField>
      ) : null}
      {type === 'date' || type === 'boolean' ? (
        <Tick
          checked={type === 'date' ? more.defaultValue === 'today' : more.defaultValue === true}
          disabled={locked('defaultValue')}
          onChange={(on) => {
            onChange(on ? { ...more, defaultValue: type === 'date' ? 'today' : true } : without('defaultValue'));
          }}
        >
          {type === 'date' ? 'Starts as today' : 'Starts as yes'}
        </Tick>
      ) : null}
      {type === 'relation' ? (
        <Tick
          checked={more.parent === true}
          disabled={locked('parent')}
          onChange={(on) => {
            set({ parent: on });
          }}
        >
          Each {one} is a line of its {whole ?? 'linked record'}
          <span className="block text-sm text-ink-muted">Like items on an order: added on its page, and locked together with it.</span>
        </Tick>
      ) : null}
      {type === 'money' ? (
        <Tick
          checked={more.convert !== undefined}
          disabled={locked('convert')}
          onChange={(on) => {
            onChange(on ? { ...more, convert: {} } : without('convert'));
          }}
        >
          Also keep it in {settings.locale.baseCurrency}
          <span className="block text-sm text-ink-muted">For amounts in other currencies, at the rate of the day.</span>
        </Tick>
      ) : null}
      {type === 'integer' ? (
        <Tick
          checked={more.plain === true}
          disabled={locked('plain')}
          onChange={(on) => {
            set({ plain: on });
          }}
        >
          Show the digits only, as 2026 and not 2,026
          <span className="block text-sm text-ink-muted">For a year, or a number that names something.</span>
        </Tick>
      ) : null}
      {UNIQUE.has(type) && !seq ? (
        <Tick
          checked={more.unique === true}
          disabled={locked('unique')}
          onChange={(on) => {
            set({ unique: on });
          }}
        >
          No two records have the same
        </Tick>
      ) : null}
      {locks ? (
        <Tick
          checked={more.editableWhenLocked === true}
          disabled={locked('editableWhenLocked')}
          onChange={(on) => {
            set({ editableWhenLocked: on });
          }}
        >
          Can be changed in locked stages too
        </Tick>
      ) : null}
    </div>
  );
}
