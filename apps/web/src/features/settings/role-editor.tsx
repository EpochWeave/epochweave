import {
  Button,
  Checkbox,
  FormField,
  Input,
  OptionSelect,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  useToast,
} from '@ew/ui/components';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { CAPABILITY_LABEL, EVERY, grantText, roleKey, withGrant, type ObjectGrant, type Role, type Scope } from './role-grants';

/** One role: what it may do in the workspace, and for one object at a time its rights and the fields it sees. */
export function RoleEditor({
  role,
  taken,
  onClose,
}: {
  role: Role | undefined;
  /** Keys that other roles have. */
  taken: readonly string[];
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const define = useWrite<{ role: Omit<Role, 'system' | 'version'>; version?: number }>('roles.define');
  const toast = useToast();
  const [label, setLabel] = useState(role?.label ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [caps, setCaps] = useState<string[]>(role?.grants.capabilities ?? []);
  const [objects, setObjects] = useState<Record<string, ObjectGrant>>(role?.grants.objects ?? {});
  // Lists kept out of the menu too: whoever takes an order has to be let into its lines.
  const all = meta.allObjects().map((o) => ({ key: o.props.key, label: o.props.labelPlural }));
  const keys = [{ key: EVERY, label: 'Every object' }, ...all];
  const [at, setAt] = useState(() => all.find((o) => role?.grants.objects[o.key] !== undefined)?.key ?? EVERY);
  const save = (): void => {
    const grants = { capabilities: caps, objects };
    define.mutate(
      {
        role: { key: role?.key ?? roleKey(label, taken), label: label.trim(), description, grants },
        ...(role ? { version: role.version } : {}),
      },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: 'Role saved' });
          onClose();
        },
      },
    );
  };
  return (
    <form
      aria-label={role ? `Edit ${role.label}` : 'New role'}
      className="relative flex max-w-4xl flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-4">
        <Button type="button" variant="ghost" size="sm" className="-ml-2.5 self-start text-ink-muted" onClick={onClose}>
          <ArrowLeft aria-hidden />
          All roles
        </Button>
        <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
          <FormField label="Name">
            {(p) => (
              <Input
                {...p}
                autoFocus={role === undefined}
                maxLength={80}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Description">
            {(p) => (
              <Input
                {...p}
                maxLength={500}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                }}
              />
            )}
          </FormField>
        </div>
      </div>

      <section aria-label="Records" className="flex flex-col gap-3">
        <h3 className="text-md font-semibold">Records</h3>
        <OptionSelect
          aria-label="Object"
          className="lg:hidden"
          value={at}
          onValueChange={setAt}
          options={keys.map((k) => ({ value: k.key, label: k.label }))}
        />
        <div className="overflow-hidden rounded-xl border border-rule lg:grid lg:grid-cols-[15rem_1fr]">
          <ul aria-label="Objects" className="flex flex-col gap-px border-r border-rule bg-sunken/60 p-1.5 max-lg:hidden">
            {keys.map((k) => (
              <li key={k.key}>
                <ObjectTab
                  label={k.label}
                  grant={objects[k.key]}
                  fallback={k.key === EVERY ? 'Also ones made later' : objects[EVERY] !== undefined ? 'As every object' : 'No access'}
                  on={at === k.key}
                  onSelect={() => {
                    setAt(k.key);
                  }}
                />
              </li>
            ))}
          </ul>
          <ObjectRights
            key={at}
            object={at}
            label={keys.find((k) => k.key === at)?.label ?? at}
            grant={objects[at] ?? {}}
            every={at === EVERY ? undefined : objects[EVERY]}
            onChange={(g) => {
              setObjects(withGrant(objects, at, g));
            }}
          />
        </div>
      </section>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-md font-semibold">Workspace</legend>
        <div className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
          {Object.entries(CAPABILITY_LABEL).map(([c, text]) => (
            <label key={c} className="flex items-start gap-2.5">
              <Checkbox
                className="mt-0.5"
                checked={caps.includes(c)}
                onCheckedChange={(v) => {
                  setCaps(v === true ? [...caps, c] : caps.filter((x) => x !== c));
                }}
              />
              {text}
            </label>
          ))}
        </div>
      </fieldset>

      {define.error ? <ErrorNote error={define.error} /> : null}
      <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-rule bg-paper px-1 py-3">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={define.isPending || label.trim() === ''}>
          Save role
        </Button>
      </div>
    </form>
  );
}

function ObjectTab({
  label,
  grant,
  fallback,
  on,
  onSelect,
}: {
  label: string;
  grant: ObjectGrant | undefined;
  fallback: string;
  on: boolean;
  onSelect: () => void;
}): ReactElement {
  const hidden = grant?.hide?.length ?? 0;
  return (
    <button
      type="button"
      aria-current={on ? 'true' : undefined}
      onClick={onSelect}
      className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left', on ? 'bg-paper shadow-xs' : 'hover:bg-ink/[0.04]')}
    >
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', on && 'font-medium')}>{label}</span>
        <span className="sr-only">, </span>
        <span className="block truncate text-xs text-ink-muted">{grantText(grant) || fallback}</span>
      </span>
      {hidden > 0 ? (
        <span className="flex items-center gap-1 text-xs tabular-nums text-ink-muted">
          <EyeOff aria-hidden className="size-3.5" />
          <span className="sr-only">, </span>
          {hidden}
          <span className="sr-only">{' hidden'}</span>
        </span>
      ) : null}
    </button>
  );
}

/** What the role may do with one object, and which of its fields it sees. */
function ObjectRights({
  object,
  label,
  grant,
  every,
  onChange,
}: {
  object: string;
  label: string;
  grant: ObjectGrant;
  /** What "Every object" already gives. */
  every: ObjectGrant | undefined;
  onChange: (g: ObjectGrant) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const given = grantText(every);
  const fields = object === EVERY ? [] : meta.fields(object);
  const hidden = grant.hide ?? [];
  const hide = (next: string[]): void => {
    onChange({ ...grant, hide: next });
  };
  const scope = (action: 'read' | 'update' | 'delete', name: string): ReactElement => (
    <Right name={name}>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        aria-label={`${name}, ${label}`}
        value={grant[action] ?? 'none'}
        onValueChange={(v) => {
          if (v !== '') onChange({ ...grant, [action]: v === 'none' ? undefined : (v as Scope) });
        }}
      >
        {[
          ['none', 'None'],
          ['own', 'Their own'],
          ['all', 'All'],
        ].map(([value = '', text]) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="px-3! data-[state=on]:bg-primary data-[state=on]:text-primary-ink pointer-coarse:h-10"
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Right>
  );
  return (
    <div className="min-w-0 bg-paper p-5">
      <h4 className="font-semibold">{label}</h4>
      {given !== '' ? (
        <p className="mt-0.5 text-sm text-ink-muted">Every object already gives: {given.toLowerCase()}. What you choose here is added.</p>
      ) : null}
      <div className="mt-2 divide-y divide-hairline">
        {scope('read', 'See')}
        <Right name="Add">
          <Switch
            aria-label={`Add, ${label}`}
            checked={grant.create === true}
            onCheckedChange={(create) => {
              onChange({ ...grant, create });
            }}
          />
        </Right>
        {scope('update', 'Edit')}
        {scope('delete', 'Delete')}
      </div>
      {fields.length > 0 ? (
        <section aria-label={`Fields of ${label}`} className="mt-6">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <h5 className="font-semibold">
              Fields{' '}
              <span className="font-normal text-ink-muted">
                {hidden.length === 0 ? 'all shown' : `${String(hidden.length)} of ${String(fields.length)} hidden`}
              </span>
            </h5>
            {hidden.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  hide([]);
                }}
              >
                Show all
              </Button>
            ) : null}
          </div>
          <p className="text-sm text-ink-muted">
            A hidden field is left out of every list, search, report, file and export this role opens.
          </p>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {fields.map((f) => (
              <li key={f.id}>
                <FieldEye
                  label={f.props.label}
                  shown={!hidden.includes(f.props.key)}
                  onChange={(shown) => {
                    hide(shown ? hidden.filter((x) => x !== f.props.key) : [...hidden, f.props.key]);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Right({ name, children }: { name: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 py-1.5">
      <span>{name}</span>
      {children}
    </div>
  );
}

/** A field with an eye: open when the role sees it, struck out when it does not. */
function FieldEye({ label, shown, onChange }: { label: string; shown: boolean; onChange: (shown: boolean) => void }): ReactElement {
  const Icon = shown ? Eye : EyeOff;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          aria-label={label}
          onClick={() => {
            onChange(!shown);
          }}
          className={cn(
            'flex h-9 w-full items-center gap-3 rounded-lg border px-3 text-left transition-colors pointer-coarse:h-11',
            shown ? 'border-rule bg-paper hover:bg-sunken' : 'border-transparent bg-sunken text-ink-muted hover:bg-muted',
          )}
        >
          <span className={cn('min-w-0 flex-1 truncate', !shown && 'line-through decoration-ink-faint')}>{label}</span>
          <Icon aria-hidden className={cn('size-4 shrink-0', shown ? 'text-thread' : 'text-ink-muted')} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{shown ? 'Shown. Click to hide' : 'Hidden. Click to show'}</TooltipContent>
    </Tooltip>
  );
}
