import { Button, EmptyState, Loading, RowsSkeleton, StatusBadge } from '@ew/ui/components';
import type { InterfaceManifest } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';

/** A published interface, as interfaces.available returns it. */
export interface Offer {
  readonly manifest: InterfaceManifest;
  readonly publisher: string;
  readonly label: 'verified' | 'community';
}

/** Published interfaces, what each needs, and the screens here that use them. */
export function InterfaceGallery(): ReactElement {
  const { id, meta } = useWorkspace();
  const offers = useRead<readonly Offer[]>('interfaces.available');
  const used = (key: string) => meta.screens().filter((s) => s.props.interface?.key === key);
  return (
    <Section title="Interfaces">
      <p className="mb-4 max-w-2xl text-ink-muted">
        Ready-made pages that show your own records. Pick one, match it to your fields, and change its choices.
      </p>
      {offers.error ? <ErrorNote error={offers.error} /> : null}
      {offers.isPending ? (
        <Loading>
          <RowsSkeleton rows={3} />
        </Loading>
      ) : offers.data?.length === 0 ? (
        <EmptyState title="No interfaces yet">Approved interfaces show here.</EmptyState>
      ) : (
        <ul className="divide-y divide-rule rounded-xl border border-rule bg-paper">
          {offers.data?.map(({ manifest: m, publisher, label }) => (
            <li key={m.key} className="flex flex-wrap items-start gap-x-6 gap-y-3 p-5">
              <div className="min-w-0 flex-1 basis-72">
                <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                  {m.name}
                  <StatusBadge>{label === 'verified' ? 'Verified' : 'Community'}</StatusBadge>
                </h3>
                <p className="mt-1">{m.summary}</p>
                <p className="mt-2 text-sm text-ink-muted">
                  Needs{' '}
                  {Object.values(m.needs)
                    .filter((n) => n.optional !== true)
                    .map((n) => n.label.toLowerCase())
                    .join(', ')}
                </p>
                {used(m.key).length > 0 ? (
                  <p className="mt-2 text-sm">
                    In use:{' '}
                    {used(m.key).map((s, i) => (
                      <span key={s.id}>
                        {i > 0 ? ', ' : ''}
                        <Link className="font-medium text-thread hover:underline" to={`/w/${id}/s/${s.id.slice('screen:'.length)}`}>
                          {s.props.name}
                        </Link>
                      </span>
                    ))}
                  </p>
                ) : null}
                <p className="mt-2 text-sm text-ink-muted">
                  {publisher}, version {m.version}
                </p>
              </div>
              <Button asChild>
                <Link to={`/w/${id}/s/new/${m.key}`}>Set up {m.name}</Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
