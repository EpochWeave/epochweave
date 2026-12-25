import { Button, FormField, Input, SimpleDialog, Spinner, Textarea, formatDateTime } from '@ew/ui/components';
import { useState, type ReactElement, type ReactNode } from 'react';
import { describeError, type LogEntry } from './api';

/** The top of a page: where it sits, its title, and its actions (the main one last). */
export function PageHeader({ title, context, actions }: { title: ReactNode; context?: ReactNode; actions?: ReactNode }): ReactElement {
  return (
    <header className="flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-hairline px-6 pt-4 pb-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        {context !== undefined ? <div className="flex items-center gap-1.5 text-xs text-ink-muted">{context}</div> : null}
        <h1 className="truncate text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      </div>
      {actions !== undefined ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function ErrorNote({ error }: { error: unknown }): ReactElement {
  return (
    <p role="alert" className="rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused">
      {describeError(error)}
    </p>
  );
}

export function Loading({ label }: { label?: string }): ReactElement {
  return (
    <div role="status" className="flex items-center gap-2 px-6 py-6 text-ink-muted">
      <Spinner />
      <span className="sr-only">{label ?? 'Loading'}</span>
    </div>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-1.5">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Label and value pairs. */
export function Facts({ items }: { items: readonly [string, ReactNode][] }): ReactElement {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-6 gap-y-1.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="min-w-0 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Every staff change asks why (the action log keeps it), and sensitive ones a fresh code from the
 * authenticator app.
 */
export function ActionDialog({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  code,
  destructive,
  children,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirm: string;
  /** Ask for a fresh authenticator code. */
  code?: boolean;
  destructive?: boolean;
  children?: ReactNode;
  onConfirm: (input: { reason: string; code: string }) => Promise<unknown>;
}): ReactElement {
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const ready = reason.trim().length >= 5 && (code !== true || /^\d{6}$/.test(value));
  const close = (o: boolean) => {
    if (!o) {
      setReason('');
      setValue('');
      setError(undefined);
    }
    onOpenChange(o);
  };
  return (
    <SimpleDialog
      open={open}
      onOpenChange={close}
      title={title}
      description={description}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              close(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant={destructive === true ? 'destructive' : 'default'}
            disabled={!ready || busy}
            onClick={() => {
              setBusy(true);
              setError(undefined);
              onConfirm({ reason: reason.trim(), code: value })
                .then(() => {
                  close(false);
                })
                .catch((e: unknown) => {
                  setError(e);
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {children}
        <FormField label="Reason" hint="Kept in the action log. At least five characters.">
          {(p) => (
            <Textarea
              {...p}
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
            />
          )}
        </FormField>
        {code === true ? (
          <FormField label="Code from your authenticator app" hint="A new code: each one works once.">
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="w-32 tabular-nums tracking-widest"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value.replace(/\D/g, ''));
                }}
              />
            )}
          </FormField>
        ) : null}
        {error !== undefined ? <ErrorNote error={error} /> : null}
      </div>
    </SimpleDialog>
  );
}

/** Staff actions in words. */
export const ACTIONS: Record<string, string> = {
  'staff.createFirstOwner': 'Made the first owner',
  'staff.invite': 'Invited a staff member',
  'staff.acceptInvite': 'Set a password and two-factor',
  'staff.signIn': 'Signed in',
  'staff.setRoles': 'Changed roles',
  'staff.suspend': 'Suspended a staff member',
  'staff.restore': 'Restored a staff member',
  'staff.resetTwoFactor': 'Reset two-factor',
  'client.note': 'Added a note',
  'client.suspend': 'Suspended a workspace',
  'client.restore': 'Restored a workspace',
  'support.request': 'Asked for support access',
  'support.read': 'Read inside a workspace',
  'module.approve': 'Approved a version',
  'module.reject': 'Rejected a version',
  'module.pull': 'Pulled a version',
  'module.feature': 'Featured a module',
  'module.unfeature': 'Stopped featuring a module',
  'publisher.invite': 'Invited a publisher',
  'publisher.endorse': 'Vouched for a publisher',
  'publisher.unverify': 'Took verification away',
  'publisher.suspend': 'Suspended a publisher',
  'publisher.restore': 'Restored a publisher',
  'publisher.revokeKey': 'Revoked a publisher key',
};

export function LogList({ entries, empty }: { entries: readonly LogEntry[]; empty?: string }): ReactElement {
  if (entries.length === 0) return <p className="text-sm text-ink-muted">{empty ?? 'Nothing yet.'}</p>;
  return (
    <ol aria-label="Action log" className="flex flex-col divide-y divide-hairline text-sm">
      {entries.map((e) => (
        <li key={e.seq} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[11rem_1fr]">
          <span className="text-ink-muted tabular-nums">{formatDateTime(e.at)}</span>
          <span className="text-ink">
            <span className="font-medium">{e.staffName ?? 'Server'}</span> {ACTIONS[e.action]?.toLowerCase() ?? e.action}
            <span className="text-ink-muted">, {e.targetName ?? e.targetId}</span>
            <span className="block text-[13px] text-ink-muted">{e.reason}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
