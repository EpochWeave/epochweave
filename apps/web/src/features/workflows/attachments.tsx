import type { WorkflowValue } from '@ew/shared/contracts';
import { Button, OptionSelect } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import type { Variable } from './domain/workflows';
import { ValueInput } from './fields';

export interface Attachment {
  readonly document: string;
  readonly record: WorkflowValue;
}

const MOST = 5;

/** Documents an email carries: which one, and of which record. */
export function Attachments({
  list,
  variables,
  onChange,
}: {
  list: readonly Attachment[];
  variables: readonly Variable[];
  onChange: (list: Attachment[]) => void;
}): ReactElement | null {
  const { meta } = useWorkspace();
  const documents = meta.documents();
  if (documents.length === 0 && list.length === 0) return null;
  const nameOf = (id: string): string => {
    const d = documents.find((x) => x.id === id);
    return d ? `${d.props.name} (${meta.object(d.props.object)?.props.labelSingular ?? d.props.object})` : id;
  };
  return (
    <div className="flex flex-col gap-3">
      {list.map((a, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-[9px] border border-rule p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{nameOf(a.document)}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange(list.filter((_, at) => at !== i));
              }}
            >
              Remove
            </Button>
          </div>
          <ValueInput
            label="Of which record"
            formulaOnly
            value={a.record}
            variables={variables.filter((v) => v.path.endsWith('.id'))}
            onChange={(v) => {
              onChange(list.map((x, at) => (at === i ? { ...x, record: v ?? { $formula: 'record.id' } } : x)));
            }}
          />
        </div>
      ))}
      {list.length < MOST && documents.length > 0 ? (
        <OptionSelect
          key={list.length}
          aria-label="Attach a document"
          placeholder="Attach a document"
          value={undefined}
          options={documents.map((d) => ({ value: d.id, label: nameOf(d.id) }))}
          onValueChange={(document) => {
            onChange([...list, { document, record: { $formula: 'record.id' } }]);
          }}
        />
      ) : null}
    </div>
  );
}
