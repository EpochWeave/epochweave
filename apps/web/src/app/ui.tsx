import { Spinner } from '@ew/ui/components';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { describeError } from '../api/client';

/** The top of a page: what it is, a line on what it is for, and its actions (the main one last). */
export function PageHeader({
  title,
  description,
  actions,
  icon: Icon,
  context,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** A one-colour icon for what the page holds. */
  icon?: LucideIcon;
  /** Where the page sits, such as the object a record belongs to. */
  context?: ReactNode;
}): ReactElement {
  return (
    <header className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-rule px-5 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {Icon !== undefined ? <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" strokeWidth={1.75} /> : null}
        <div className="flex min-w-0 flex-col">
          <h1 className="flex min-w-0 items-center gap-1.5 text-md leading-tight font-semibold text-ink">
            {context !== undefined ? (
              <>
                <span className="truncate font-normal text-ink-muted">{context}</span>
                <span aria-hidden className="text-ink-faint">
                  /
                </span>
              </>
            ) : null}
            <span className="truncate">{title}</span>
          </h1>
          {description !== undefined ? <p className="truncate pt-0.5 text-sm text-ink-muted">{description}</p> : null}
        </div>
      </div>
      {actions !== undefined ? <div className="flex items-center gap-2">{actions}</div> : null}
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
    <div role="status" className="flex items-center gap-2 px-6 py-6 text-muted-foreground">
      <Spinner />
      <span className="sr-only">{label ?? 'Loading'}</span>
    </div>
  );
}

/** A titled group on a page, separated by a rule rather than boxed. */
export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-2">
        <h2 className="text-md font-semibold text-ink">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
