import type { ReportProps } from '@ew/shared/contracts';
import { Button, EmptyState } from '@ew/ui/components';
import { Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { IconByName } from '../../shared/ui/icons';
import { PageHeader } from '../../shared/ui/page';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { PinButton } from '../sidebar';
import { reportIcon } from '../../shared/ui/own-icon';
import { keyFromLabel } from '../../shared/metadata/changes';
import { newReport } from './domain/figures';
import { FiguresDialog } from './figures-dialog';

function Row({ to, icon, name, note, report }: { to: string; icon: string; name: string; note: string; report: string }): ReactElement {
  return (
    <li className="flex min-w-0 items-center bg-paper pr-2 transition-colors hover:bg-sunken">
      <Link to={to} className="group flex min-w-0 flex-1 items-center gap-3 py-3 pr-2 pl-4 focus-visible:relative focus-visible:z-10">
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-ink-muted group-hover:bg-thread-soft group-hover:text-thread"
        >
          <IconByName name={icon} className="size-[1.1rem]" strokeWidth={1.8} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">{name}</span>
          <span className="block truncate text-sm text-ink-muted">{note}</span>
        </span>
      </Link>
      <PinButton report={report} name={name} />
    </li>
  );
}

/** Every report you can open. */
export function ReportsList(): ReactElement {
  const { id, meta, can } = useWorkspace();
  const navigate = useNavigate();
  const [making, setMaking] = useState(false);
  const save = useWrite<{ id: string; props: ReportProps; expectedVersion: number }>('reports.save');
  const base = `/w/${id}`;
  const reports = meta.reports();
  return (
    <>
      <PageHeader
        title="Reports"
        description="Pin the ones you check often to the sidebar."
        {...(can('manageViews') && meta.objects().length > 0
          ? {
              actions: (
                <Button
                  size="lg"
                  onClick={() => {
                    setMaking(true);
                  }}
                >
                  <Plus aria-hidden />
                  New report
                </Button>
              ),
            }
          : {})}
      />
      <div className="max-w-4xl px-6 pb-10 pt-2">
        {reports.length === 0 ? (
          <EmptyState title="No reports yet">Modules add reports, and people who manage the workspace can make them.</EmptyState>
        ) : (
          <ul className="grid gap-px overflow-hidden rounded-sheet border border-rule bg-rule sm:grid-cols-2">
            {reports.map((r) => (
              <Row
                key={r.id}
                to={`${base}/r/${r.id.slice('report:'.length)}`}
                report={r.id}
                icon={reportIcon(r.props)}
                name={r.props.name}
                note={r.props.description ?? `${String(r.props.elements.filter((b) => b.hidden !== true).length)} blocks`}
              />
            ))}
            {reports.length % 2 === 1 ? <li aria-hidden className="hidden bg-paper sm:block" /> : null}
          </ul>
        )}
      </div>
      {making ? (
        <FiguresDialog
          title="New report"
          named
          action="Make report"
          busy={save.isPending}
          error={save.error}
          onClose={() => {
            setMaking(false);
          }}
          onDone={(f, name) => {
            const report = `custom.${keyFromLabel(name) || 'report'}${String(meta.version)}`;
            save.mutate(
              { id: `report:${report}`, props: newReport(meta, name, f), expectedVersion: meta.version },
              { onSuccess: () => void navigate(`${base}/r/${report}`) },
            );
          }}
        />
      ) : null}
    </>
  );
}
