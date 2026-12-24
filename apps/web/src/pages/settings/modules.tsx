import { Button, EmptyState, SimpleDialog, StatusBadge } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { useApply } from '../../app/apply';
import { ErrorNote, Loading, Section } from '../../app/ui';
import { useRead, useWorkspace } from '../../app/workspace';

interface Listing {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly tier: 'system' | 'official' | 'partner';
  readonly publisher: string;
  readonly latest: string;
  readonly versions: readonly string[];
  readonly requires: Readonly<Record<string, string>>;
}

const TIER: Record<Listing['tier'], string> = { system: 'System', official: 'Official', partner: 'Partner' };

/**
 * The modules this workspace can add. Installing, upgrading and removing are change sets, checked
 * against the whole workspace and applied as a new metadata version like any other change.
 */
export function Modules(): ReactElement {
  const { meta, can } = useWorkspace();
  const list = useRead<{ modules: Listing[] }>('modules.available');
  const apply = useApply();
  const [removing, setRemoving] = useState<Listing>();
  const installed = new Map(meta.resolved.modules.map((m) => [m.key, m.version]));
  const editable = can('manageMetadata');
  const modules = list.data?.modules ?? [];
  return (
    <Section title="Modules">
      <p className="max-w-prose text-ink-muted">
        A module adds ready-made objects, stages, rules, workflows and pages. What you change in them stays yours when a module is upgraded.
      </p>
      {list.error ? <ErrorNote error={list.error} /> : null}
      {apply.error ? <ErrorNote error={apply.error} /> : null}
      {list.isLoading ? (
        <Loading />
      ) : modules.length === 0 ? (
        <EmptyState title="No modules on offer">Modules appear here when the registry publishes them.</EmptyState>
      ) : (
        <ul aria-label="Modules">
          {modules.map((m) => {
            const current = installed.get(m.key);
            const needs = Object.keys(m.requires);
            return (
              <li key={m.key} className="flex flex-wrap items-start justify-between gap-3 border-b border-rule py-4">
                <div className="min-w-0 max-w-prose">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {m.name}
                    <StatusBadge>{TIER[m.tier]}</StatusBadge>
                    {current !== undefined ? <StatusBadge tone="settled">Installed {current}</StatusBadge> : null}
                  </p>
                  <p className="mt-1 text-ink-muted">{m.description}</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {m.publisher} · version {m.latest}
                    {needs.length > 0 ? ` · needs ${needs.join(', ')}` : ''}
                  </p>
                </div>
                {editable ? (
                  <div className="flex gap-1">
                    {current === undefined ? (
                      <Button
                        size="sm"
                        disabled={apply.busy}
                        aria-label={`Install ${m.name}`}
                        onClick={() => {
                          apply.run(`Install ${m.name}`, [{ op: 'installModule', module: m.key, version: m.latest }]);
                        }}
                      >
                        Install
                      </Button>
                    ) : (
                      <>
                        {current !== m.latest && m.versions.indexOf(current) > 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={apply.busy}
                            aria-label={`Upgrade ${m.name} to ${m.latest}`}
                            onClick={() => {
                              apply.run(`Upgrade ${m.name} to ${m.latest}`, [{ op: 'upgradeModule', module: m.key, version: m.latest }]);
                            }}
                          >
                            Upgrade to {m.latest}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={apply.busy}
                          aria-label={`Remove ${m.name}`}
                          onClick={() => {
                            setRemoving(m);
                          }}
                        >
                          Remove
                        </Button>
                      </>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <SimpleDialog
        open={removing !== undefined}
        onOpenChange={(o) => {
          if (!o) setRemoving(undefined);
        }}
        title={`Remove ${removing?.name ?? 'this module'}?`}
        description="Its objects, stages, rules, workflows and pages leave the workspace, with your changes to them."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setRemoving(undefined);
              }}
            >
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) apply.run(`Remove ${removing.name}`, [{ op: 'uninstallModule', module: removing.key }]);
                setRemoving(undefined);
              }}
            >
              Remove module
            </Button>
          </>
        }
      >
        <p className="text-ink-muted">If records are stored in its objects, you are asked again before any data is deleted.</p>
      </SimpleDialog>
      {apply.confirm}
    </Section>
  );
}
