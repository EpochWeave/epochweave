import { Button, Input, SimpleDialog, Textarea, cn } from '@ew/ui/components';
import type { LucideIcon } from 'lucide-react';
import { useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ErrorNote } from './list';

/** Six boxes for an authenticator code: typing moves on, Backspace moves back, a paste fills all. */
export function CodeBoxes({
  value,
  onChange,
  label = 'Code from your authenticator app',
  large,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  large?: boolean;
}): ReactElement {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const id = useId();
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');
  const set = (i: number, d: string) => {
    const next = digits.slice();
    next[i] = d;
    onChange(next.join('').slice(0, 6));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="font-medium text-ink">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex gap-1.5">
        {digits.map((d, i) => (
          <Input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-label={`Digit ${String(i + 1)}`}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            value={d}
            className={cn(
              'rounded-[9px] p-0 text-center font-semibold tabular-nums focus-visible:border-brand focus-visible:ring-brand-soft',
              large === true ? 'h-[50px] w-11 text-xl' : 'h-[46px] w-10 text-lg',
            )}
            onPaste={(e) => {
              const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
              if (t !== '') {
                e.preventDefault();
                onChange(t);
                refs.current[Math.min(t.length, 5)]?.focus();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && d === '' && i > 0) refs.current[i - 1]?.focus();
            }}
            onChange={(e) => {
              const ch = e.target.value.replace(/\D/g, '').slice(-1);
              set(i, ch);
              if (ch !== '' && i < 5) refs.current[i + 1]?.focus();
            }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Every staff change asks why (the action log keeps it, and the owner may see it), and sensitive
 * ones a fresh 6-digit code.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  confirmIcon: ConfirmIcon,
  code,
  destructive,
  reasonHint = 'kept in the action log',
  ready: extraReady = true,
  children,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirm: string;
  confirmIcon?: LucideIcon;
  code?: boolean;
  destructive?: boolean;
  reasonHint?: string;
  /** Whatever else the dialog asks for is filled in (a choice in its own fields). */
  ready?: boolean;
  children?: ReactNode;
  onConfirm: (input: { reason: string; code: string }) => Promise<unknown>;
}): ReactElement {
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const reasonId = useId();
  const ready = extraReady && reason.trim().length >= 5 && (code !== true || /^\d{6}$/.test(value));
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
      title={<span className="text-lg font-semibold tracking-tight text-ink">{title}</span>}
      description={description}
      actions={
        <>
          <Button
            variant="outline"
            className="h-9 rounded-[9px] px-3.5"
            onClick={() => {
              close(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant={destructive === true ? 'destructive' : 'default'}
            className={cn(
              'h-9 rounded-[9px] px-3.5 font-semibold',
              destructive === true && 'bg-refused text-white hover:bg-refused/90 disabled:bg-refused/40',
            )}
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
                  setValue('');
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            {ConfirmIcon !== undefined ? <ConfirmIcon aria-hidden /> : null}
            {confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        {children}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className="font-medium text-ink">
            Reason <span className="font-normal text-ink-muted">{reasonHint}</span>
          </label>
          <Textarea
            id={reasonId}
            rows={3}
            value={reason}
            className="resize-none rounded-[9px]"
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
        </div>
        {code === true ? (
          <div className="flex flex-col gap-1">
            <CodeBoxes value={value} onChange={setValue} />
            <span className="text-[12.5px] text-ink-muted">A new code: each one works once.</span>
          </div>
        ) : null}
        {error !== undefined ? <ErrorNote error={error} /> : null}
      </div>
    </SimpleDialog>
  );
}
