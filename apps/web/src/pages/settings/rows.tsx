import { cn } from '@ew/ui/components';
import { Check } from 'lucide-react';
import { useId, type ReactElement, type ReactNode } from 'react';

/** The heading of a settings page: where it sits, its name and what it is for. */
export function SettingsPage({
  crumb,
  title,
  lede,
  children,
}: {
  crumb: string;
  title: string;
  lede: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1.5">
        <p className="text-[13px] text-ink-muted">{crumb}</p>
        <h2 className="text-2xl font-semibold tracking-tight text-ink">{title}</h2>
        <p className="max-w-[62ch] text-ink-muted">{lede}</p>
      </header>
      {children}
    </div>
  );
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
  top,
  children,
}: {
  label: string;
  description?: string | undefined;
  /** Show a quiet "Saved" beside the control. */
  saved?: boolean;
  /** Align to the top (a control taller than one line). */
  top?: boolean;
  children: (p: { id: string; 'aria-describedby'?: string }) => ReactNode;
}): ReactElement {
  const id = useId();
  const hint = `${id}-hint`;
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
        <div className="min-w-0 flex-1">{children({ id, ...(description !== undefined ? { 'aria-describedby': hint } : {}) })}</div>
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
