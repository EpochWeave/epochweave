import { Button, LedgerTable, StatusBadge } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { NavLink } from 'react-router';
import { Section } from '../../app/ui';
import { useRead, useWorkspace } from '../../app/workspace';
import type { AvailableConnector } from '../../domain/connectors';
import { outdated } from '../../domain/step-panel';
import { layerName } from '../../domain/metadata';
import { STEP_LABEL, triggerText } from '../../domain/workflows';

/** The workspace's workflows: what starts each, how many steps, whether it is on. */
export function WorkflowList(): ReactElement {
  const { id, meta, can } = useWorkspace();
  const rows = meta.workflows();
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const drafts = useRead<{ workflow: string; name: string; savedAt: string }[]>('workflows.drafts', {}, { enabled: can('manageMetadata') });
  const draftOf = (wf: string) => drafts.data?.find((d) => d.workflow === wf);
  const unpublished = (drafts.data ?? []).filter((d) => meta.component(d.workflow) === undefined);
  return (
    <Section
      title="Workflows"
      actions={
        can('manageMetadata') ? (
          <Button asChild size="sm">
            <NavLink to={`/w/${id}/builder/workflow/new`}>New workflow</NavLink>
          </Button>
        ) : undefined
      }
    >
      {unpublished.length > 0 ? (
        <div className="mb-4 flex flex-col gap-1 rounded-lg border border-rule p-3">
          <p className="text-sm font-medium">Not published yet</p>
          <ul className="flex flex-col gap-1">
            {unpublished.map((d) => (
              <li key={d.workflow} className="flex items-center gap-2 text-sm">
                <NavLink className="font-medium underline-offset-2 hover:underline" to={`/w/${id}/builder/workflow/${d.workflow}`}>
                  {d.name}
                </NavLink>
                <span className="text-ink-muted">draft saved {new Date(d.savedAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <LedgerTable
        caption="Workflows"
        rows={rows}
        rowKey={(w) => w.id}
        empty="No workflow yet. A workflow runs steps when something happens: a record changes, a time comes, someone runs it."
        columns={[
          {
            key: 'name',
            label: 'Name',
            render: (w) => (
              <NavLink className="font-medium underline-offset-2 hover:underline" to={`/w/${id}/builder/workflow/${w.id}`}>
                {w.props.name}
              </NavLink>
            ),
          },
          { key: 'trigger', label: 'Starts', render: (w) => triggerText(meta, w.props.trigger) },
          {
            key: 'steps',
            label: 'Steps',
            render: (w) => w.props.steps.map((s) => STEP_LABEL[s.type]).join(', '),
          },
          {
            key: 'status',
            label: 'Status',
            render: (w) => (
              <span className="flex flex-wrap items-center gap-1.5">
                <StatusBadge tone={w.props.enabled === false ? 'neutral' : 'settled'}>
                  {w.props.enabled === false ? 'Off' : 'Active'}
                </StatusBadge>
                {draftOf(w.id) ? <StatusBadge tone="attention">Unpublished changes</StatusBadge> : null}
                {(() => {
                  const n = outdated(w.props, catalog.data ?? []).length;
                  return n > 0 ? (
                    <StatusBadge tone="attention">{n === 1 ? '1 step to update' : `${String(n)} steps to update`}</StatusBadge>
                  ) : null;
                })()}
              </span>
            ),
          },
          { key: 'from', label: 'From', render: (w) => layerName(w.definedBy) },
        ]}
      />
    </Section>
  );
}
