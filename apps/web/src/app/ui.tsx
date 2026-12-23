import { Spinner } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';
import { describeError } from '../api/client';

/** The top of a page: what it is, a line on what it is for, and its actions (the main one last). */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}): ReactElement {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-rule px-6 pb-4 pt-6">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold text-ink">{title}</h1>
        {description !== undefined ? <p className="mt-1 max-w-prose text-ink-muted">{description}</p> : null}
      </div>
      {actions !== undefined ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function ErrorNote({ error }: { error: unknown }): ReactElement {
  return (
    <p role="alert" className="border-l-2 border-refused bg-refused-soft px-3 py-2 text-refused">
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
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-1.5">
        <h2 className="text-md font-medium text-ink">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
