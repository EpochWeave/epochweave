import { BoxSkeleton, TextSkeleton, cn } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';
import { describeError } from '../api/client';

/** The top of a page: what it is, a line on what it is for, and its actions. */
export function PageHeader({
  title,
  description,
  actions,
  context,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Where the page sits, such as the object a record belongs to. */
  context?: ReactNode;
}): ReactElement {
  return (
    <header className="flex shrink-0 flex-col gap-0.5 px-6 pb-3 pt-3.5">
      {context !== undefined ? <p className="truncate text-sm text-ink-muted">{context}</p> : null}
      <TitleRow actions={actions}>
        <PageTitle>{title}</PageTitle>
      </TitleRow>
      {description !== undefined ? <p className="max-w-[70ch] pt-0.5 text-sm text-ink-muted">{description}</p> : null}
    </header>
  );
}

/** As tall as the buttons beside it, so that they stand on one line; a long title goes on below, never the buttons. */
const TITLE = 'min-w-0 py-0.5 text-xl leading-8 sm:text-2xl font-semibold tracking-tight text-ink pointer-coarse:py-1.5';
export const PageTitle = ({ children, className }: { children: ReactNode; className?: string | undefined }): ReactElement => (
  <h1 className={cn(TITLE, 'max-sm:[overflow-wrap:anywhere] sm:truncate', className)}>{children}</h1>
);

/** A title and a page's actions on their way, as tall as they will be. */
export const TitleShape = ({ className }: { className: string }): ReactElement => (
  <div className={cn(TITLE, 'max-w-full')}>
    <TextSkeleton className={className} />
  </div>
);
export const ActionsShape = (): ReactElement => <BoxSkeleton className="h-9 w-36 rounded-lg opacity-60 pointer-coarse:h-11" />;

/** The first line of every page: its title, and what can be done there at the end of the same line. */
export function TitleRow({ children, actions }: { children: ReactNode; actions?: ReactNode }): ReactElement {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
      {actions !== undefined && actions !== null ? (
        <div className="flex max-w-[60%] shrink-0 items-center gap-2 print:hidden">{actions}</div>
      ) : null}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }): ReactElement {
  return (
    <p role="alert" className="rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused">
      {describeError(error)}
    </p>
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
