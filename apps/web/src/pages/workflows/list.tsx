import { Button, LedgerTable, StatusBadge } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { NavLink } from 'react-router';
import { Section } from '../../app/ui';
import { useWorkspace } from '../../app/workspace';
import { layerName } from '../../domain/metadata';
import { STEP_LABEL, triggerText } from '../../domain/workflows';

/** The workspace's workflows: what starts each, how many steps, whether it is on. */
export function WorkflowList(): ReactElement {
  const { id, meta, can } = useWorkspace();
  const rows = meta.workflows();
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
              <StatusBadge tone={w.props.enabled === false ? 'neutral' : 'settled'}>
                {w.props.enabled === false ? 'Off' : 'Active'}
              </StatusBadge>
            ),
          },
          { key: 'from', label: 'From', render: (w) => layerName(w.definedBy) },
        ]}
      />
    </Section>
  );
}
