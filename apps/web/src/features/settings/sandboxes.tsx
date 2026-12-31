import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  Label,
  SimpleDialog,
  Switch,
  formatDate,
  useToast,
  Loading,
  RowsSkeleton,
  TextSkeleton,
  skeletonWidth,
  times,
} from '@ew/ui/components';
import { FlaskConical, Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';
import { SettingsGroup, SettingsPage } from '../../shared/ui/settings-rows';

interface Sandbox {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly createdBy: { id: string; name: string } | null;
  readonly copiedRecords: boolean;
  readonly promotedAt: string | null;
}

type Op =
  | { op: 'upsertEntry'; entry: { id: string; op: string; type?: string; props?: { label?: unknown; labelSingular?: unknown } } }
  | { op: 'removeEntry'; id: string }
  | { op: 'installModule' | 'upgradeModule'; module: string; version: string }
  | { op: 'uninstallModule'; module: string };

interface Preview {
  readonly ops: Op[];
  readonly conflicts: string[];
  readonly report: { ok: boolean; destructive: string[]; issues: { severity: string; message: string }[] } | null;
}

/** "field:custom.item.price" → "Field custom.item.price"; with its label when the entry has one. */
function describe(op: Op): string {
  const kindAndKey = (id: string): string => {
    const [kind = '', key = id] = id.split(':');
    return `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${key}`;
  };
  switch (op.op) {
    case 'upsertEntry': {
      const label = op.entry.props?.label ?? op.entry.props?.labelSingular;
      return `${op.entry.op === 'define' ? 'Add or change' : 'Customize'} ${kindAndKey(op.entry.id)}${typeof label === 'string' ? ` (${label})` : ''}`;
    }
    case 'removeEntry':
      return `Remove ${kindAndKey(op.id)}`;
    case 'installModule':
      return `Install ${op.module} ${op.version}`;
    case 'upgradeModule':
      return `Upgrade ${op.module} to ${op.version}`;
    case 'uninstallModule':
      return `Uninstall ${op.module}`;
  }
}

/**
 * Sandboxes (ADR 0029): copies of this workspace for trying changes. What changes there comes back
 * here only when promoted, through the same checks as any change.
 */
export function Sandboxes(): ReactElement {
  const list = useRead<{ sandboxes: Sandbox[] }>('sandboxes.list');
  const [creating, setCreating] = useState(false);
  const [promoting, setPromoting] = useState<Sandbox>();
  const [deleting, setDeleting] = useState<Sandbox>();
  const rows = list.data?.sandboxes ?? [];
  const newButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <Plus aria-hidden />
      New sandbox
    </Button>
  );
  return (
    <SettingsPage>
      {list.error ? <ErrorNote error={list.error} /> : null}
      {list.isLoading ? (
        <SettingsGroup title="Sandboxes">
          <Loading label="Loading sandboxes" className="divide-y divide-hairline">
            <RowsSkeleton rows={2} lead="icon" end={3} className="px-[18px] py-3" />
          </Loading>
        </SettingsGroup>
      ) : rows.length === 0 ? (
        <EmptyState title="No sandboxes" action={newButton}>
          Try changes on a copy of this workspace first. Nothing reaches this workspace until you promote it.
        </EmptyState>
      ) : (
        <SettingsGroup title="Sandboxes">
          {rows.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 px-[18px] py-3">
              <FlaskConical aria-hidden className="size-[18px] shrink-0 text-ink-muted" strokeWidth={1.8} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">{s.name}</p>
                <p className="text-[13px] text-ink-muted">
                  Made {formatDate(s.createdAt.slice(0, 10))}
                  {s.createdBy ? ` by ${s.createdBy.name}` : ''}, {s.copiedRecords ? 'with records' : 'without records'}
                  {s.promotedAt ? `. Last promoted ${formatDate(s.promotedAt.slice(0, 10))}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link to={`/w/${s.id}`}>Open</Link>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPromoting(s);
                  }}
                >
                  Promote
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => {
                    setDeleting(s);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
          <div className="flex justify-end px-[18px] py-3">{newButton}</div>
        </SettingsGroup>
      )}
      {creating ? (
        <NewSandbox
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
      {promoting ? (
        <Promote
          sandbox={promoting}
          onClose={() => {
            setPromoting(undefined);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteSandbox
          sandbox={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}

function NewSandbox({ onClose }: { onClose: () => void }): ReactElement {
  const create = useWrite<{ name: string; copyRecords: boolean }, { id: string; name: string }>('sandboxes.create');
  // The workspace menu lists sandboxes too.
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [copy, setCopy] = useState(true);
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="New sandbox"
      description="A copy of this workspace's modules, customizations and settings. It never calls outside services."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={create.isPending || name.trim() === ''}
            onClick={() => {
              create.mutate(
                { name: name.trim(), copyRecords: copy },
                {
                  onSuccess: (r) => {
                    void client.invalidateQueries({ queryKey: ['me'] });
                    toast({ tone: 'settled', message: `${r.name} is ready` });
                    onClose();
                  },
                },
              );
            }}
          >
            {create.isPending ? 'Copying' : 'Create sandbox'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              placeholder="Trying the new price list"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="copy-records">Copy records</Label>
            <p className="text-[13px] text-ink-muted">Up to 200,000. Off gives an empty copy.</p>
          </div>
          <Switch id="copy-records" checked={copy} onCheckedChange={setCopy} />
        </div>
        {create.error ? <ErrorNote error={create.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

function Promote({ sandbox, onClose }: { sandbox: Sandbox; onClose: () => void }): ReactElement {
  const preview = useRead<Preview>('sandboxes.preview', { sandbox: sandbox.id });
  const promote = useWrite<{ sandbox: string; approveDestructive: boolean }, { version: number; ops: number }>('sandboxes.promote');
  const toast = useToast();
  const [approve, setApprove] = useState(false);
  const p = preview.data;
  const destructive = p?.report?.destructive ?? [];
  const errors = (p?.report?.issues ?? []).filter((i) => i.severity === 'error');
  const ready =
    p !== undefined && p.ops.length > 0 && p.conflicts.length === 0 && p.report?.ok === true && (destructive.length === 0 || approve);
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Promote ${sandbox.name}`}
      description="Its changes become a new version of this workspace. Records stay where they are."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ready || promote.isPending}
            onClick={() => {
              promote.mutate(
                { sandbox: sandbox.id, approveDestructive: approve },
                {
                  onSuccess: (r) => {
                    toast({ tone: 'settled', message: `Promoted as version ${r.version}` });
                    onClose();
                  },
                },
              );
            }}
          >
            {p && p.ops.length > 0 ? `Promote ${p.ops.length} ${p.ops.length === 1 ? 'change' : 'changes'}` : 'Promote'}
          </Button>
        </>
      }
    >
      {preview.error ? <ErrorNote error={preview.error} /> : null}
      {!p ? (
        <Loading label="Comparing the two" className="flex flex-col gap-1 text-[13.5px]">
          {times(4).map((n) => (
            <TextSkeleton key={n} className={skeletonWidth(n + 2)} />
          ))}
        </Loading>
      ) : p.conflicts.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-ink">This workspace changed the same things since the sandbox was made:</p>
          <ul className="list-disc pl-5 text-[13.5px] text-ink-muted">
            {p.conflicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      ) : p.ops.length === 0 ? (
        <p className="text-ink-muted">Nothing has changed in the sandbox since it was made or last promoted.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <ul aria-label="Changes" className="flex flex-col gap-1 text-[13.5px] text-ink">
            {p.ops.map((o, i) => (
              <li key={i}>{describe(o)}</li>
            ))}
          </ul>
          {errors.length > 0 ? (
            <ul className="list-disc pl-5 text-[13.5px] text-refused">
              {errors.map((e) => (
                <li key={e.message}>{e.message}</li>
              ))}
            </ul>
          ) : null}
          {destructive.length > 0 ? (
            <div className="flex items-start gap-2 rounded-lg bg-refused-soft p-3">
              <Checkbox
                id="approve-destructive"
                checked={approve}
                onCheckedChange={(v) => {
                  setApprove(v === true);
                }}
              />
              <Label htmlFor="approve-destructive" className="text-[13.5px] leading-snug font-normal">
                This removes stored data here ({destructive.join(', ')}). I understand.
              </Label>
            </div>
          ) : null}
        </div>
      )}
      {promote.error ? <ErrorNote error={promote.error} /> : null}
    </SimpleDialog>
  );
}

function DeleteSandbox({ sandbox, onClose }: { sandbox: Sandbox; onClose: () => void }): ReactElement {
  const remove = useWrite<{ sandbox: string }>('sandboxes.delete');
  const client = useQueryClient();
  const toast = useToast();
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Delete ${sandbox.name}?`}
      description="The sandbox and everything in it go. This workspace is not affected."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate(
                { sandbox: sandbox.id },
                {
                  onSuccess: () => {
                    void client.invalidateQueries({ queryKey: ['me'] });
                    toast({ tone: 'neutral', message: `${sandbox.name} deleted` });
                    onClose();
                  },
                },
              );
            }}
          >
            Delete sandbox
          </Button>
        </>
      }
    >
      {remove.error ? <ErrorNote error={remove.error} /> : <span />}
    </SimpleDialog>
  );
}
