import { type ReactElement, useState } from 'react';
import { Button, FormField, Input } from '@ew/ui/components';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import type { WorkflowInfo } from '../../shared/metadata/metadata';
import { ErrorNote } from '../../shared/ui/page';

/** A connector trigger the service sends to: its secret address, shown on request (polled triggers need none). */
export function ConnectorHook({ workflow }: { workflow: WorkflowInfo }): ReactElement {
  const [path, setPath] = useState<string>();
  const reveal = useWrite<{ workflow: string }, { path: string }>('workflows.connectorHook');
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <p className="text-sm text-ink-muted">
        If this trigger is sent by the service, give it this address. Anyone with the address can send to it, so keep it in the
        service&apos;s settings only.
      </p>
      {path !== undefined ? (
        <FormField label="Address">
          {(p) => <Input {...p} readOnly value={`${location.origin}${path}`} className="font-mono text-xs" />}
        </FormField>
      ) : null}
      {reveal.error ? <ErrorNote error={reveal.error} /> : null}
      {path === undefined ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={reveal.isPending}
          onClick={() => {
            reveal.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setPath(r.path);
                },
              },
            );
          }}
        >
          Show the address
        </Button>
      ) : null}
    </div>
  );
}

const WEBHOOK_HEADERS = [
  ['x-ew-timestamp', 'The time now, in milliseconds since 1970'],
  ['x-ew-signature', 'sha256= and the HMAC-SHA256, in hex, of the timestamp, a dot and the exact body, made with the secret'],
  ['x-ew-delivery', 'Optional: an id of your own. The same id sent twice runs once'],
] as const;

/** Where other systems send requests, and the secret they sign them with. */
export function Webhook({ workflow }: { workflow: WorkflowInfo }): ReactElement {
  const { id } = useWorkspace();
  const [secret, setSecret] = useState<string>();
  const reveal = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.webhookSecret');
  const rotate = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.rotateWebhookSecret');
  const path = workflow.props.trigger.type === 'webhook' ? workflow.props.trigger.path : '';
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <FormField label="Address" hint="POST the fields here as JSON, with these headers">
        {(p) => <Input {...p} readOnly value={`${location.origin}/v1/hooks/${id}/${path}`} className="font-mono text-xs" />}
      </FormField>
      <dl className="flex flex-col gap-2 text-xs text-ink-muted">
        {WEBHOOK_HEADERS.map(([header, meaning]) => (
          <div key={header}>
            <dt className="font-mono text-ink">{header}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
      {secret !== undefined ? (
        <FormField label="Secret" hint="Keep it in the sending system only">
          {(p) => <Input {...p} readOnly value={secret} className="font-mono text-xs" />}
        </FormField>
      ) : null}
      {reveal.error || rotate.error ? <ErrorNote error={reveal.error ?? rotate.error} /> : null}
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={reveal.isPending}
          onClick={() => {
            reveal.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setSecret(r.secret);
                },
              },
            );
          }}
        >
          Show the secret
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={rotate.isPending}
          onClick={() => {
            rotate.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setSecret(r.secret);
                },
              },
            );
          }}
        >
          Make a new secret
        </Button>
      </div>
    </div>
  );
}
