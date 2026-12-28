import type { ConnectionAbilities, ConnectorDefinition, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import { Button, FormField, Input, OptionSelect, SimpleDialog, StatusBadge } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { connectorLook, outputTypes, type AvailableConnector } from '../connectors/domain/connectors';
import { groupsOf, newerVersion, shapeOf, stepChange, type StepChange } from './domain/step-catalog';
import type { Variable } from './domain/workflows';
import { ModuleTile } from '../../shared/ui/module-art';
import { ValueInput } from './fields';

type Step = WorkflowStep & Record<string, unknown>;
type ConnectorTrigger = Extract<WorkflowTrigger, { type: 'connector' }>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The connector and definition a step or trigger uses: the version it was made with (an older
 * published one is read on its own), else the newest (ADR 0040).
 */
export function usePinned(
  connectorKey: string | undefined,
  version: string | undefined,
): { app?: AvailableConnector; def?: ConnectorDefinition; newer?: string; loading: boolean } {
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const app =
    catalog.data?.find((a) => a.source === 'platform' && a.definition.key === connectorKey) ??
    catalog.data?.find((a) => a.definition.key === connectorKey);
  const older = app !== undefined && app.source === 'platform' && version !== undefined && version !== app.definition.version;
  const old = useRead<AvailableConnector>(
    'connectors.get',
    { source: 'platform', key: connectorKey, version },
    { enabled: older && connectorKey !== undefined },
  );
  const def = older ? old.data?.definition : app?.definition;
  const newer = newerVersion(app, version);
  return {
    ...(app ? { app } : {}),
    ...(def ? { def } : {}),
    ...(newer !== undefined ? { newer } : {}),
    loading: catalog.isLoading || (older && old.isLoading),
  };
}

/** The app's name and logo, the version the step uses, and Update this step when a newer one exists. */
function PinBar({
  app,
  version,
  newer,
  change,
  onUpdate,
}: {
  app: AvailableConnector;
  version: string | undefined;
  newer: string | undefined;
  change: StepChange | undefined;
  onUpdate: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const d = app.definition;
  const list = (label: string, items: readonly { label: string }[]) =>
    items.length > 0 ? (
      <li>
        {label}: {items.map((i) => i.label).join(', ')}
      </li>
    ) : null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-rule p-3">
      <div className="flex items-center gap-3">
        <ModuleTile m={connectorLook(d)} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{d.name}</p>
          <p className="text-xs text-ink-muted">{version !== undefined ? `Version ${version}` : 'Newest version'}</p>
        </div>
        {newer !== undefined ? <StatusBadge tone="attention">{newer} available</StatusBadge> : null}
      </div>
      {newer !== undefined ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setOpen(true);
          }}
        >
          Update this step
        </Button>
      ) : null}
      <SimpleDialog
        open={open}
        onOpenChange={setOpen}
        title={`Update to ${d.name} ${newer ?? ''}?`}
        description={`This step keeps running ${version ?? 'its version'} until you update it.`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={change?.missing !== false}
              onClick={() => {
                onUpdate();
                setOpen(false);
              }}
            >
              Update this step
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-sm">
          {change === undefined ? (
            <p className="text-ink-muted">Reading what changed…</p>
          ) : change.missing ? (
            <p className="text-refused">{newer} no longer has this. Choose another one from the panel instead.</p>
          ) : (
            <>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {list('New inputs', change.inputsAdded)}
                {list('Inputs it no longer takes (their values are dropped)', change.inputsRemoved)}
                {list('New results', change.resultsAdded)}
                {list('Results it no longer gives', change.resultsRemoved)}
              </ul>
              {change.inputsAdded.length + change.inputsRemoved.length + change.resultsAdded.length + change.resultsRemoved.length === 0 ? (
                <p className="text-ink-muted">Same inputs and results; your values stay as they are.</p>
              ) : null}
              {change.requiredAdded.length > 0 ? (
                <p className="text-attention">Fill in {change.requiredAdded.map((p) => p.label).join(', ')} after updating.</p>
              ) : null}
              {change.resultsRemoved.length > 0 ? (
                <p className="text-attention">Later steps that use the results it no longer gives will need changing.</p>
              ) : null}
            </>
          )}
        </div>
      </SimpleDialog>
    </div>
  );
}

/** Choose one of the workspace's connections to this app, or go connect it. */
function ConnectionChoice({
  app,
  abilities,
  value,
  onChange,
}: {
  app: AvailableConnector | undefined;
  abilities: readonly ConnectionAbilities[];
  value: string;
  onChange: (key: string) => void;
}): ReactElement {
  const { id } = useWorkspace();
  const mine = app ? abilities.filter((a) => a.connector.key === app.definition.key) : abilities;
  if (app && mine.length === 0)
    return (
      <div className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-sm">
        <p>Connect {app.definition.name} to use this step.</p>
        <Button asChild size="sm" variant="outline" className="self-start">
          <Link to={`/w/${id}/settings/connections`}>Connect {app.definition.name}</Link>
        </Button>
      </div>
    );
  return (
    <FormField label="Connection">
      {(p) => (
        <OptionSelect
          {...p}
          value={value}
          options={mine.map((a) => ({ value: a.connection, label: app ? a.name : `${a.name} (${a.connector.name})` }))}
          onValueChange={onChange}
        />
      )}
    </FormField>
  );
}

/** A connector action step: its app and version, the connection, the action and its inputs. */
export function ConnectorActionFields({
  st,
  abilities,
  onChange,
  variables,
}: {
  st: Step;
  abilities: readonly ConnectionAbilities[];
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const conn = abilities.find((a) => a.connection === st['connection']);
  // Steps saved before versions were kept name only a connection.
  const connectorKey = str(st['connector']) || conn?.connector.key;
  const version = typeof st['version'] === 'string' ? st['version'] : undefined;
  const { app, def, newer } = usePinned(connectorKey, version);
  const action = def?.actions.find((a) => a.key === st['action']);
  const input = (st['input'] as Record<string, WorkflowValue> | undefined) ?? {};
  const latestAction = app?.definition.actions.find((a) => a.key === st['action']);
  const groupName = (key: string | undefined) => (def ? groupsOf(def) : []).find((g) => g.key === key)?.name;
  const pinned = { ...(connectorKey !== undefined ? { connector: connectorKey } : {}), ...(def ? { version: def.version } : {}) };
  return (
    <div className="flex flex-col gap-4">
      {app ? (
        <PinBar
          app={app}
          version={version}
          newer={newer}
          change={action ? stepChange(shapeOf(action), shapeOf(latestAction)) : undefined}
          onUpdate={() => {
            if (!latestAction) return;
            const keep = new Set(latestAction.input.map((p) => p.key));
            const outputs = outputTypes(latestAction.output?.fields ?? []);
            const { outputs: _o, ...rest } = st;
            onChange({
              ...rest,
              version: app.definition.version,
              input: Object.fromEntries(Object.entries(input).filter(([k]) => keep.has(k))),
              ...(Object.keys(outputs).length > 0 ? { outputs } : {}),
            });
          }}
        />
      ) : null}
      <ConnectionChoice
        app={app}
        abilities={abilities}
        value={str(st['connection'])}
        onChange={(v) => {
          const next = abilities.find((a) => a.connection === v);
          // Another app's connection starts the step over on that app's newest version.
          if (next && next.connector.key !== connectorKey)
            onChange({ id: st.id, type: 'connectorAction', connection: v, connector: next.connector.key, action: '', input: {} });
          else onChange({ ...st, connection: v, ...pinned });
        }}
      />
      {def ? (
        <FormField label="Action" hint={action?.description}>
          {(p) => (
            <OptionSelect
              {...p}
              value={str(st['action'])}
              options={def.actions.map((a) => {
                const g = groupName(a.group);
                return { value: a.key, label: `${g !== undefined ? `${g}: ` : ''}${a.name}${a.kind === 'read' ? ' (looks up)' : ''}` };
              })}
              onValueChange={(v) => {
                const chosen = def.actions.find((a) => a.key === v);
                const outputs = outputTypes(chosen?.output?.fields ?? []);
                const { outputs: _o, ...rest } = st;
                onChange({ ...rest, ...pinned, action: v, input: {}, ...(Object.keys(outputs).length > 0 ? { outputs } : {}) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {(action?.input ?? []).map((param) => (
        <ValueInput
          key={param.key}
          label={`${param.label}${param.required === true ? '' : ' (optional)'}`}
          multiline={param.type === 'longText' || param.type === 'json'}
          placeholder={param.placeholder ?? param.description}
          value={input[param.key]}
          variables={variables}
          onChange={(v) => {
            const rest = Object.fromEntries(Object.entries(input).filter(([k]) => k !== param.key));
            onChange({ ...st, input: v === undefined ? rest : { ...rest, [param.key]: v } });
          }}
        />
      ))}
      {action?.destructive === true ? (
        <p className="text-xs text-refused">This action deletes or cannot be undone in {def?.name}.</p>
      ) : null}
      {action ? (
        <FormField label="If the service answers with an error">
          {(p) => (
            <OptionSelect
              {...p}
              value={st['failOnError'] === false ? 'continue' : 'fail'}
              options={[
                { value: 'fail', label: 'Stop the run' },
                { value: 'continue', label: 'Carry on (later steps check ok)' },
              ]}
              onValueChange={(v) => {
                const { failOnError: _f, ...rest } = st;
                onChange(v === 'continue' ? { ...rest, failOnError: false } : rest);
              }}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
}

/** A connector trigger: its app and version, the connection, the trigger, its settings and condition. */
export function ConnectorTriggerFields({
  trigger,
  abilities,
  onChange,
  condition,
}: {
  trigger: ConnectorTrigger;
  abilities: readonly ConnectionAbilities[];
  onChange: (t: WorkflowTrigger) => void;
  condition: (t: ConnectorTrigger) => ReactElement;
}): ReactElement {
  const conn = abilities.find((a) => a.connection === trigger.connection);
  const connectorKey = trigger.connector ?? conn?.connector.key;
  const { app, def, newer } = usePinned(connectorKey, trigger.version);
  const t = def?.triggers.find((x) => x.key === trigger.trigger);
  const latest = app?.definition.triggers.find((x) => x.key === trigger.trigger);
  const pinned = { ...(connectorKey !== undefined ? { connector: connectorKey } : {}), ...(def ? { version: def.version } : {}) };
  return (
    <>
      {app ? (
        <PinBar
          app={app}
          version={trigger.version}
          newer={newer}
          change={t ? stepChange(shapeOf(t), shapeOf(latest)) : undefined}
          onUpdate={() => {
            if (!latest) return;
            const keep = new Set(latest.input.map((p) => p.key));
            onChange({
              ...trigger,
              version: app.definition.version,
              fields: outputTypes(latest.output),
              input: Object.fromEntries(Object.entries(trigger.input ?? {}).filter(([k]) => keep.has(k))),
            });
          }}
        />
      ) : null}
      <ConnectionChoice
        app={app}
        abilities={abilities}
        value={trigger.connection}
        onChange={(v) => {
          const next = abilities.find((a) => a.connection === v);
          if (next && next.connector.key !== connectorKey)
            onChange({ type: 'connector', connection: v, connector: next.connector.key, trigger: '', fields: {} });
          else onChange({ ...trigger, connection: v, ...pinned });
        }}
      />
      {def ? (
        <FormField
          label="When"
          hint={
            t?.kind === 'webhook'
              ? 'The service sends these to the workflow’s own address (shown after you save)'
              : t?.kind === 'poll'
                ? 'Checked every few minutes'
                : undefined
          }
        >
          {(p) => (
            <OptionSelect
              {...p}
              value={trigger.trigger}
              options={def.triggers.map((x) => ({ value: x.key, label: x.name }))}
              onValueChange={(v) => {
                const chosen = def.triggers.find((x) => x.key === v);
                onChange({ ...trigger, ...pinned, trigger: v, input: {}, fields: outputTypes(chosen?.output ?? []) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {(t?.input ?? []).map((param) => (
        <FormField key={param.key} label={param.label} hint={param.description} required={param.required === true}>
          {(p) => (
            <Input
              {...p}
              value={String(trigger.input?.[param.key] ?? '')}
              onChange={(e) => {
                const rest = Object.fromEntries(Object.entries(trigger.input ?? {}).filter(([k]) => k !== param.key));
                onChange({ ...trigger, input: e.target.value === '' ? rest : { ...rest, [param.key]: e.target.value } });
              }}
            />
          )}
        </FormField>
      ))}
      {t ? (
        <>
          <p className="text-xs text-ink-muted">
            Later steps can use{' '}
            {Object.keys(trigger.fields).length > 0
              ? Object.keys(trigger.fields)
                  .map((k) => `payload.${k}`)
                  .join(', ')
              : 'nothing typed from this trigger yet'}
            .
          </p>
          {condition(trigger)}
        </>
      ) : null}
    </>
  );
}
