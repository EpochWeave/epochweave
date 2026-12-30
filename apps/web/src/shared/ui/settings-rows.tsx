import { cn } from '@ew/ui/components';
import { Check } from 'lucide-react';
import { useId, type ReactElement, type ReactNode } from 'react';

/** The body of a settings page; its title and breadcrumb are in the page header, as on records. */
export function SettingsPage({ children }: { children: ReactNode }): ReactElement {
  return <div className="flex flex-col gap-8">{children}</div>;
}

/** A group of settings: a short heading, an optional reason, and its rows in one panel. */
export function SettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}): ReactElement {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex max-w-[880px] flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 id={id} className="text-[15px] font-semibold text-ink">
          {title}
        </h3>
        {description !== undefined ? <p className="text-[13.5px] text-ink-muted">{description}</p> : null}
      </div>
      <div className="divide-y divide-hairline rounded-xl border border-hairline bg-surface">{children}</div>
    </section>
  );
}

/**
 * One setting: its name and why it matters on the left, the control on the right. The control gets
 * the label's id, so the name is read with it.
 */
export function SettingRow({
  label,
  description,
  saved,
  error,
  top,
  children,
}: {
  label: string;
  description?: string | undefined;
  /** Show a quiet "Saved" beside the control. */
  saved?: boolean;
  /** Why the last change of this setting was not saved. */
  error?: string | undefined;
  /** Align to the top (a control taller than one line). */
  top?: boolean;
  children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}): ReactElement {
  const id = useId();
  const hint = `${id}-hint`;
  const fault = `${id}-error`;
  const about = [description !== undefined ? hint : '', error !== undefined ? fault : ''].filter(Boolean).join(' ');
  return (
    <div
      className={cn(
        'grid gap-2 px-[18px] py-3.5 sm:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] sm:gap-6',
        top ? 'items-start' : 'items-center',
      )}
    >
      <div className="min-w-0">
        <label htmlFor={id} className="block font-medium text-ink">
          {label}
        </label>
        {description !== undefined ? (
          <p id={hint} className="mt-0.5 text-[13px] leading-snug text-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          {children({
            id,
            ...(about !== '' ? { 'aria-describedby': about } : {}),
            ...(error !== undefined ? { 'aria-invalid': true } : {}),
          })}
          {error !== undefined ? (
            <p id={fault} role="alert" className="mt-1.5 text-[13px] text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        {saved ? (
          <span role="status" className="inline-flex shrink-0 items-center gap-1 text-[12.5px] text-settled">
            <Check aria-hidden className="size-3.5" strokeWidth={2.4} />
            Saved
          </span>
        ) : null}
      </div>
    </div>
  );
}
