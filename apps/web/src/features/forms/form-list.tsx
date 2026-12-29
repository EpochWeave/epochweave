import { Button, EmptyState, Loading, RowsSkeleton, StatusBadge } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { received, type PublicPageRow } from '../public-pages';

/** The workspace's forms, and every screen that is open to anybody. */
export function FormList(): ReactElement {
  const { id, meta } = useWorkspace();
  const pages = useRead<readonly PublicPageRow[]>('publicPages.list');
  const rows = meta.screens().flatMap((s) => {
    const page = pages.data?.find((p) => p.screen === s.id);
    return s.props.form || page ? [{ s, page }] : [];
  });
  return (
    <Section
      title="Forms and public pages"
      actions={
        <Button asChild size="sm">
          <Link to={`/w/${id}/s/new-form`}>New form</Link>
        </Button>
      }
    >
      <p className="mb-4 max-w-2xl text-ink-muted">
        A form makes one record from its answers. A form, or a screen drawn by an interface, can be made public: anybody with its address
        opens it without signing in.
      </p>
      {pages.error ? <ErrorNote error={pages.error} /> : null}
      {pages.isPending ? (
        <Loading>
          <RowsSkeleton rows={3} />
        </Loading>
      ) : rows.length === 0 ? (
        <EmptyState title="No forms yet">Make one for enquiries, bookings or applications.</EmptyState>
      ) : (
        <ul className="divide-y divide-rule rounded-xl border border-rule bg-paper">
          {rows.map(({ s, page }) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
              <div className="min-w-0 flex-1 basis-60">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <Link className="hover:underline" to={`/w/${id}/s/${s.id.slice('screen:'.length)}`}>
                    {s.props.name}
                  </Link>
                  {page ? <StatusBadge tone="settled">Public</StatusBadge> : null}
                  {page?.changed === true ? <StatusBadge>Changes to publish</StatusBadge> : null}
                </p>
                <p className="mt-0.5 truncate text-sm text-ink-muted">
                  {s.props.form
                    ? `Makes ${meta.object(s.props.form.object)?.props.labelPlural.toLowerCase() ?? s.props.form.object}`
                    : 'Interface'}
                  {page ? `. ${received(page.received)}` : ''}
                </p>
              </div>
              {page ? (
                <a
                  className="max-w-full truncate text-sm font-medium text-thread hover:underline"
                  href={page.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {page.url.replace(/^https?:\/\//, '')}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
