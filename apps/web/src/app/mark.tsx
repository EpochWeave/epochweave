import type { ReactElement } from 'react';

/** The EpochWeave mark: amber weave and slate. With an empty label it is decoration only. */
export function Mark({ className, label = 'EpochWeave' }: { className?: string; label?: string }): ReactElement {
  return (
    <svg viewBox="0 0 32 32" className={className} {...(label === '' ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}>
      <path d="M4 4h14l-4 6H10v3h6l-3 5h-3v4h8l-4 6H4z" className="fill-brand" />
      <path d="M20 4h8l-6 12 6 12h-8l-4-8 3-4z" className="fill-night-muted" />
    </svg>
  );
}
