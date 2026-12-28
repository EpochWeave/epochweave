import type { ReactElement, ReactNode } from 'react';

/** A block's frame: its title and what it holds. */
export function BlockFrame({
  title,
  action,
  children,
  bare,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  bare?: boolean;
}): ReactElement {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      {title !== undefined || action !== undefined ? (
        <div className="flex min-h-7 items-center gap-2">
          {title !== undefined ? <h3 className="flex-1 font-semibold text-ink">{title}</h3> : <span className="flex-1" />}
          {action}
        </div>
      ) : null}
      {bare === true ? children : <div className="min-w-0">{children}</div>}
    </section>
  );
}
