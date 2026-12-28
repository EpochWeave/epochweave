import { Button, FormField, Input, OptionSelect, notify, Loading, FormSkeleton, BoxSkeleton } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';

interface AiSettings {
  readonly provider: 'anthropic' | 'openai';
  readonly model: string;
  readonly connection: string;
  readonly monthlyTokenLimit?: number;
}
interface SettingsResult {
  readonly settings: AiSettings | null;
  readonly usage: {
    month: string;
    inputTokens: number;
    outputTokens: number;
    calls: number;
    byPurpose: { purpose: string; tokens: number; calls: number }[];
  };
}

const PROVIDERS = [
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI or a compatible API' },
];

/** Which model the workspace's AI uses, through which connection, with what budget. */
export function AiSettingsPage(): ReactElement {
  const data = useRead<SettingsResult>('ai.settings');
  const connections = useRead<{ key: string; name: string; kind: string }[]>('connections.list');
  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data || !connections.data)
    return (
      <Section title="AI">
        <Loading className="flex max-w-xl flex-col gap-4">
          <FormSkeleton fields={4} />
          <BoxSkeleton className="h-8 w-36 rounded-lg opacity-60" />
        </Loading>
      </Section>
    );
  return (
    <AiForm key={JSON.stringify(data.data.settings)} current={data.data} connections={connections.data.filter((c) => c.kind === 'http')} />
  );
}

function AiForm({ current, connections }: { current: SettingsResult; connections: { key: string; name: string }[] }): ReactElement {
  const s = current.settings;
  const [provider, setProvider] = useState<AiSettings['provider']>(s?.provider ?? 'anthropic');
  const [model, setModel] = useState(s?.model ?? '');
  const [connection, setConnection] = useState(s?.connection);
  const [limit, setLimit] = useState(s?.monthlyTokenLimit !== undefined ? String(s.monthlyTokenLimit) : '');
  const configure = useWrite<{ settings: AiSettings }>('ai.configure');
  const clear = useWrite<Record<string, never>>('ai.clear');
  const used = current.usage.inputTokens + current.usage.outputTokens;
  const limitValue = limit.trim() === '' ? undefined : Number(limit.replace(/[,\s]/g, ''));
  const save = (): void => {
    if (connection === undefined) return;
    configure.mutate(
      { settings: { provider, model: model.trim(), connection, ...(limitValue !== undefined ? { monthlyTokenLimit: limitValue } : {}) } },
      {
        onSuccess: () => {
          notify({ tone: 'settled', message: 'AI settings saved' });
        },
      },
    );
  };
  return (
    <div className="flex flex-col gap-8">
      <Section title="AI">
        <p className="max-w-prose text-muted-foreground">
          The AI writes blueprints and answers in this workspace. It works only through the model you choose here, with your key, and
          everything it proposes is shown before anything changes.
        </p>
        <div className="grid max-w-xl gap-4">
          <FormField label="Provider">
            {(p) => (
              <OptionSelect
                {...p}
                value={provider}
                options={PROVIDERS}
                onValueChange={(v) => {
                  setProvider(v === 'openai' ? 'openai' : 'anthropic');
                }}
              />
            )}
          </FormField>
          <FormField label="Model" hint="The provider’s name for the model, as written in its documentation.">
            {(p) => (
              <Input
                {...p}
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField
            label="Connection with the key"
            hint={
              provider === 'anthropic'
                ? 'A web API connection to https://api.anthropic.com with the key in the x-api-key header.'
                : 'A web API connection to the provider’s base URL ending in /v1 (for OpenAI, https://api.openai.com/v1) with the key as a bearer token.'
            }
          >
            {(p) => (
              <OptionSelect
                {...p}
                value={connection}
                placeholder={connections.length === 0 ? 'Add a web API connection first' : 'Choose a connection'}
                disabled={connections.length === 0}
                options={connections.map((c) => ({ value: c.key, label: c.name }))}
                onValueChange={setConnection}
              />
            )}
          </FormField>
          <FormField label="Monthly token budget" hint="Optional. Calls stop for the rest of the month once it is used.">
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                placeholder="No limit"
                value={limit}
                onChange={(e) => {
                  setLimit(e.target.value);
                }}
              />
            )}
          </FormField>
          {configure.error ? <ErrorNote error={configure.error} /> : null}
          <div className="flex gap-2">
            <Button
              disabled={
                configure.isPending ||
                model.trim() === '' ||
                connection === undefined ||
                (limitValue !== undefined && !Number.isSafeInteger(limitValue))
              }
              onClick={save}
            >
              Save AI settings
            </Button>
            {s ? (
              <Button
                variant="outline"
                disabled={clear.isPending}
                onClick={() => {
                  clear.mutate(
                    {},
                    {
                      onSuccess: () => {
                        notify({ tone: 'neutral', message: 'AI turned off' });
                      },
                    },
                  );
                }}
              >
                Turn AI off
              </Button>
            ) : null}
          </div>
        </div>
      </Section>
      <Section title={`Usage in ${current.usage.month}`}>
        <p className="text-muted-foreground">
          {used.toLocaleString()} tokens in {current.usage.calls.toLocaleString()} {current.usage.calls === 1 ? 'call' : 'calls'}
          {s?.monthlyTokenLimit !== undefined ? ` of ${s.monthlyTokenLimit.toLocaleString()}` : ''}.
        </p>
        {current.usage.byPurpose.length > 0 ? (
          <ul className="max-w-md text-sm">
            {current.usage.byPurpose.map((p) => (
              <li key={p.purpose} className="flex justify-between border-b py-1.5">
                <span>{p.purpose.split('@')[0]}</span>
                <span className="tabular-nums text-muted-foreground">{p.tokens.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </div>
  );
}
