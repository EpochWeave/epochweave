import { Button, Checkbox, FormField, Input, Mark, OptionSelect, Textarea, cn, useToast } from '@ew/ui/components';
import { askedIn, canBeAsked, type FormUse } from '@ew/shared/contracts';
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { keyFromLabel } from '../../shared/metadata/changes';
import type { WorkspaceMeta } from '../../shared/metadata/metadata';
import { ErrorNote } from '../../shared/ui/page';
import { useQuietCommand, useRead, useRefresh, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { FormBody, FormLayout } from './form-body';
import { PublicPageButton } from '../public-pages';

const NONE = '__none__';

const askable = (meta: WorkspaceMeta, object: string) => meta.fields(object).filter((f) => canBeAsked(f.props) && f.props.hidden !== true);

/** A first form of an object: what must be filled in, and the fields people usually meet first. */
function firstForm(meta: WorkspaceMeta, object: string): FormUse {
  const fields = askable(meta, object);
  const first = fields.filter((f, n) => f.props.required === true || n < 5);
  const title = meta.object(object)?.props.titleField;
  // Without its name nobody could tell the records apart.
  return { object, fields: first.map((f) => ({ field: f.props.key, ...(f.props.key === title ? { required: true } : {}) })) };
}

export function NewForm(): ReactElement {
  const { meta } = useWorkspace();
  const object = meta.objects().find((o) => askable(meta, o.props.key).length > 0)?.props.key;
  if (object === undefined)
    return (
      <div className="p-6">
        <ErrorNote error={new Error('Add an object with a field first; a form makes its records.')} />
      </div>
    );
  return <Shown start={firstForm(meta, object)} startName="New form" />;
}

/** A form inside the app: filled in by whoever is signed in, and edited by whoever may change screens. */
export function FormPage({ id, name, saved }: { id: string; name: string; saved: FormUse }): ReactElement {
  return <Shown key={JSON.stringify(saved)} id={id} start={saved} startName={name} />;
}

function Shown({ id, start, startName }: { id?: string; start: FormUse; startName: string }): ReactElement {
  const { id: ws, meta, settings, can } = useWorkspace();
  const navigate = useNavigate();
  const toast = useToast();
  const command = useQuietCommand();
  const refresh = useRefresh();
  const logo = useRead<{ logo: string | null }>('workspace.logo');
  const save = useWrite<{ id: string; props: unknown; expectedVersion: number }>('screens.save');
  const [form, setForm] = useState(start);
  const [name, setName] = useState(startName);
  const [editing, setEditing] = useState(id === undefined);
  const changed = id === undefined || name !== startName || JSON.stringify(form) !== JSON.stringify(start);
  const asked = useMemo(
    () => askedIn(form, (o) => meta.fields(o).map((f) => f.props), settings.locale.baseCurrency),
    [form, meta, settings.locale.baseCurrency],
  );
  const keep = (): void => {
    const screen = id ?? `screen:custom.${keyFromLabel(name) || 'form'}${String(meta.version)}`;
    save.mutate(
      { id: screen, expectedVersion: meta.version, props: { name, elements: [], form } },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: id === undefined ? `${name} is saved and in the sidebar` : `${name} is saved` });
          if (id === undefined) void navigate(`/w/${ws}/s/${screen.slice('screen:'.length)}`, { replace: true });
        },
      },
    );
  };
  const quiet = 'text-night-ink hover:bg-night-raised hover:text-white';
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-night px-4 py-2 text-night-ink sm:px-5">
        <Mark className="size-[26px]" label="" />
        <h1 className="truncate font-semibold text-white">{name}</h1>
        <span className="flex-1" />
        <div className="flex flex-wrap items-center gap-1 max-sm:order-last max-sm:w-full">
          {id !== undefined && !changed ? <PublicPageButton screen={id} name={name} className={quiet} /> : null}
          {can('manageViews') ? (
            <Button
              variant="ghost"
              aria-pressed={editing}
              className={cn(quiet, editing && 'bg-night-raised text-white')}
              onClick={() => {
                setEditing(!editing);
              }}
            >
              <SlidersHorizontal aria-hidden />
              Edit form
            </Button>
          ) : null}
          {changed ? (
            <Button disabled={asked.length === 0 || name.trim() === '' || save.isPending} onClick={keep}>
              Save
            </Button>
          ) : null}
        </div>
        <Link
          to={id === undefined ? `/w/${ws}/builder/~/forms` : `/w/${ws}`}
          className="shrink-0 font-semibold text-night-accent hover:underline"
        >
          Back to the app
        </Link>
      </header>
      {save.error ? <ErrorNote error={save.error} /> : null}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-h-0 min-w-0 flex-1 overflow-y-auto">
          <FormLayout
            client={settings.business.tradingName ?? settings.name}
            logo={logo.data?.logo ?? null}
            title={name}
            intro={form.intro}
          >
            <FormBody
              asked={asked}
              button={form.button}
              thanks={form.thanks}
              onSend={async (record, values) => {
                if (changed) throw new Error('Save this form first; then it can be filled in.');
                await command('records.create', { object: form.object, id: record, values: { ...values, ...form.preset } });
                refresh();
              }}
            />
          </FormLayout>
        </main>
        {editing ? <FormEditor form={form} name={name} onName={setName} onChange={setForm} /> : null}
      </div>
    </div>
  );
}

function FormEditor({
  form,
  name,
  onName,
  onChange,
}: {
  form: FormUse;
  name: string;
  onName: (name: string) => void;
  onChange: (form: FormUse) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const [open, setOpen] = useState<string>();
  const all = askable(meta, form.object);
  const rest = all.filter((f) => !form.fields.some((x) => x.field === f.props.key));
  const missing = rest.filter((f) => f.props.required === true && form.preset?.[f.props.key] === undefined);
  const set = (patch: Partial<Record<'intro' | 'button' | 'thanks', string>>): void => {
    const next = { ...form, ...patch };
    onChange(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== '')) as FormUse);
  };
  const setField = (key: string, patch: Partial<FormUse['fields'][number]>): void => {
    onChange({
      ...form,
      fields: form.fields.map((f) =>
        f.field === key
          ? (Object.fromEntries(Object.entries({ ...f, ...patch }).filter(([, v]) => v !== '' && v !== false)) as typeof f)
          : f,
      ),
    });
  };
  const move = (from: number, to: number): void => {
    const fields = [...form.fields];
    const [one] = fields.splice(from, 1);
    if (!one) return;
    fields.splice(to, 0, one);
    onChange({ ...form, fields });
  };
  const choices = all.filter((f) => f.props.type === 'select' && !form.fields.some((x) => x.field === f.props.key));
  return (
    <aside aria-label="Edit form" className="flex shrink-0 flex-col gap-6 overflow-y-auto border-l border-rule bg-paper p-5 lg:w-[23rem]">
      <FormField label="Title">
        {(p) => (
          <Input
            {...p}
            value={name}
            onChange={(e) => {
              onName(e.target.value);
            }}
          />
        )}
      </FormField>
      <FormField label="Each answer makes">
        {(p) => (
          <OptionSelect
            {...p}
            value={form.object}
            options={meta
              .objects()
              .filter((o) => askable(meta, o.props.key).length > 0)
              .map((o) => ({ value: o.props.key, label: o.props.labelSingular }))}
            onValueChange={(object) => {
              const { intro, button, thanks } = form;
              onChange({
                ...firstForm(meta, object),
                ...(intro !== undefined ? { intro } : {}),
                ...(button !== undefined ? { button } : {}),
                ...(thanks !== undefined ? { thanks } : {}),
              });
            }}
          />
        )}
      </FormField>
      <section aria-label="Questions">
        <h2 className="mb-2 font-semibold text-ink">Questions</h2>
        <ul className="divide-y divide-rule border-y border-rule">
          {form.fields.map((a, n) => {
            const f = all.find((x) => x.props.key === a.field);
            const label = a.label ?? f?.props.label ?? a.field;
            return (
              <li key={a.field} className="py-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={open === a.field}
                    className="touch min-w-0 flex-1 truncate py-1 text-left font-medium text-ink hover:underline"
                    onClick={() => {
                      setOpen(open === a.field ? undefined : a.field);
                    }}
                  >
                    {label}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={n === 0}
                    aria-label={`Move ${label} up`}
                    onClick={() => {
                      move(n, n - 1);
                    }}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={n === form.fields.length - 1}
                    aria-label={`Move ${label} down`}
                    onClick={() => {
                      move(n, n + 1);
                    }}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                </div>
                {open === a.field ? (
                  <div className="flex flex-col gap-3 py-3">
                    <FormField label="Question">
                      {(p) => (
                        <Input
                          {...p}
                          placeholder={f?.props.label}
                          value={a.label ?? ''}
                          onChange={(e) => {
                            setField(a.field, { label: e.target.value });
                          }}
                        />
                      )}
                    </FormField>
                    <FormField label="Help under it">
                      {(p) => (
                        <Input
                          {...p}
                          value={a.help ?? ''}
                          onChange={(e) => {
                            setField(a.field, { help: e.target.value });
                          }}
                        />
                      )}
                    </FormField>
                    <div className="flex items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          disabled={f?.props.required === true}
                          checked={a.required === true || f?.props.required === true}
                          onCheckedChange={(v) => {
                            setField(a.field, { required: v === true });
                          }}
                        />
                        Must be answered
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={form.fields.length === 1}
                        onClick={() => {
                          onChange({ ...form, fields: form.fields.filter((x) => x.field !== a.field) });
                        }}
                      >
                        Take off
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {rest.length > 0 ? (
          <div className="mt-3">
            <OptionSelect
              aria-label="Add a question"
              placeholder="Add a question"
              value={undefined}
              options={rest.map((f) => ({ value: f.props.key, label: f.props.label }))}
              onValueChange={(field) => {
                onChange({ ...form, fields: [...form.fields, { field }] });
              }}
            />
          </div>
        ) : null}
        {missing.length > 0 ? (
          <p className="mt-2 text-sm text-destructive">
            {missing.map((f) => f.props.label).join(' and ')} must be filled in on every{' '}
            {meta.object(form.object)?.props.labelSingular.toLowerCase()}. Ask for {missing.length === 1 ? 'it' : 'them'}, or nothing can be
            sent.
          </p>
        ) : null}
        <p className="mt-2 text-[13px] text-ink-muted">
          Links to other records, people and files cannot be asked: they would show or take what is not theirs.
        </p>
      </section>
      {choices.length > 0 ? (
        <section aria-label="Set without asking" className="flex flex-col gap-3">
          <div>
            <h2 className="font-semibold text-ink">Set without asking</h2>
            <p className="text-sm text-ink-muted">Every record this form makes gets these.</p>
          </div>
          {choices.map((f) => (
            <FormField key={f.props.key} label={f.props.label}>
              {(p) => (
                <OptionSelect
                  {...p}
                  value={String(form.preset?.[f.props.key] ?? NONE)}
                  options={[{ value: NONE, label: 'Nothing' }, ...(f.props.options ?? []).map((o) => ({ value: o.id, label: o.label }))]}
                  onValueChange={(v) => {
                    const { [f.props.key]: _old, ...others } = form.preset ?? {};
                    const preset = v === NONE ? others : { ...others, [f.props.key]: v };
                    const { preset: _all, ...without } = form;
                    onChange(Object.keys(preset).length > 0 ? { ...without, preset } : without);
                  }}
                />
              )}
            </FormField>
          ))}
        </section>
      ) : null}
      <FormField label="Introduction">
        {(p) => (
          <Textarea
            {...p}
            value={form.intro ?? ''}
            onChange={(e) => {
              set({ intro: e.target.value });
            }}
          />
        )}
      </FormField>
      <FormField label="Button">
        {(p) => (
          <Input
            {...p}
            placeholder="Send"
            value={form.button ?? ''}
            onChange={(e) => {
              set({ button: e.target.value });
            }}
          />
        )}
      </FormField>
      <FormField label="After sending">
        {(p) => (
          <Textarea
            {...p}
            placeholder="Thank you. It was sent."
            value={form.thanks ?? ''}
            onChange={(e) => {
              set({ thanks: e.target.value });
            }}
          />
        )}
      </FormField>
    </aside>
  );
}
