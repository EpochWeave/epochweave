import { EmptyState, Loading } from '@ew/ui/components';
import { ArrowRight } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { IconByName } from '../../shared/ui/icons';
import { ErrorNote, PageHeader } from '../../shared/ui/page';
import { LinksLoading } from '../../shared/ui/page-loading';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { dashboardPath, type DashboardSummary } from './pin';
import { reportPath } from '../../shared/metadata/report-path';

function Row({ to, icon, name, note }: { to: string; icon: string; name: string; note: string }): ReactElement {
  return (
    <li className="bg-paper">
      <Link
        to={to}
        className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-sunken focus-visible:relative focus-visible:z-10"
      >
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-ink-muted group-hover:bg-brand-soft group-hover:text-brand-ink"
        >
          <IconByName name={icon} className="size-[1.1rem]" strokeWidth={1.8} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">{name}</span>
          <span className="block truncate text-sm text-ink-muted">{note}</span>
        </span>
        <ArrowRight aria-hidden className="size-4 text-ink-faint group-hover:text-ink" />
      </Link>
    </li>
  );
}

/** Every report and dashboard you can open: the workspace's, then your own dashboards. */
export function ReportsList(): ReactElement {
  const { id, meta } = useWorkspace();
  const dashboards = useRead<DashboardSummary[]>('dashboards.list');
  const base = `/w/${id}`;
  const reports = meta.reports().filter((r) => r.props.kind !== 'dashboard');
  const all = dashboards.data ?? [];
  return (
    <>
      <PageHeader
        title="Reports"
        description="Reports and dashboards. Pin any report block to a dashboard to keep the numbers you check together."
      />
      <div className="flex max-w-4xl flex-col gap-8 px-6 pb-10 pt-2">
        {dashboards.error ? <ErrorNote error={dashboards.error} /> : null}
        <section aria-labelledby="dashboards" className="flex flex-col gap-3">
          <h2 id="dashboards" className="text-sm font-medium text-ink-muted">
            Dashboards
          </h2>
          {dashboards.isLoading ? (
            <Loading label="Loading dashboards">
              <LinksLoading links={2} />
            </Loading>
          ) : all.length === 0 ? (
            <p className="rounded-xl border border-dashed border-rule px-4 py-5 text-sm text-ink-muted">
              No dashboards yet. Open a report and use the pin on a block to start one.
            </p>
          ) : (
            <ul className="grid gap-px overflow-hidden rounded-sheet border border-rule bg-rule sm:grid-cols-2">
              {all.map((d) => (
                <Row
                  key={d.id}
                  to={`${base}${dashboardPath(d.id)}`}
                  icon="dashboard"
                  name={d.name}
                  note={`${d.shared ? 'Shared' : 'Only you'}, ${String(d.blocks)} block${d.blocks === 1 ? '' : 's'}`}
                />
              ))}
              {all.length % 2 === 1 ? <li aria-hidden className="hidden bg-paper sm:block" /> : null}
            </ul>
          )}
        </section>
        <section aria-labelledby="reports" className="flex flex-col gap-3">
          <h2 id="reports" className="text-sm font-medium text-ink-muted">
            Reports
          </h2>
          {reports.length === 0 ? (
            <EmptyState title="No reports yet">Modules add reports, and people who manage the workspace can build them.</EmptyState>
          ) : (
            <ul className="grid gap-px overflow-hidden rounded-sheet border border-rule bg-rule sm:grid-cols-2">
              {reports.map((r) => (
                <Row
                  key={r.id}
                  to={`${base}${reportPath(r)}`}
                  icon={r.props.icon ?? 'chart'}
                  name={r.props.name}
                  note={r.props.description ?? `${String(r.props.elements.filter((b) => b.hidden !== true).length)} blocks`}
                />
              ))}
              {reports.length % 2 === 1 ? <li aria-hidden className="hidden bg-paper sm:block" /> : null}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
