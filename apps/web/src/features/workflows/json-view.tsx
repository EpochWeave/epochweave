import { Button, cn } from '@ew/ui/components';
import { Copy } from 'lucide-react';
import type { ReactElement } from 'react';

/**
 * A value as a tree people can open and close: objects and lists fold, the first levels open.
 * Used to show what a run step was given and gave (ADR 0041).
 */
export function JsonView({
  value,
  label,
  open = 2,
  onCopy,
}: {
  value: unknown;
  label?: string;
  /** Levels open at first. */
  open?: number;
  onCopy?: (text: string) => void;
}): ReactElement {
  return (
    <div className="relative rounded-lg border border-rule bg-sunken px-3 py-2 font-mono text-xs leading-relaxed">
      {onCopy ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Copy ${label ?? 'value'}`}
          className="absolute top-1 right-1"
          onClick={() => {
            onCopy(JSON.stringify(value, null, 2));
          }}
        >
          <Copy aria-hidden />
        </Button>
      ) : null}
      <Node name={label} value={value} depth={0} open={open} />
    </div>
  );
}

function Leaf({ value }: { value: unknown }): ReactElement {
  if (value === null || value === undefined) return <span className="text-ink-muted">{value === null ? 'null' : 'nothing'}</span>;
  if (typeof value === 'string')
    return value === '' ? <span className="text-ink-muted">empty text</span> : <span className="break-all text-settled">"{value}"</span>;
  if (typeof value === 'number' || typeof value === 'bigint') return <span className="text-thread">{String(value)}</span>;
  if (typeof value === 'boolean') return <span className="text-attention">{String(value)}</span>;
  return <span>{JSON.stringify(value)}</span>;
}

function Node({ name, value, depth, open }: { name: string | undefined; value: unknown; depth: number; open: number }): ReactElement {
  const key = name !== undefined ? <span className="text-ink">{name}: </span> : null;
  if (value === null || typeof value !== 'object')
    return (
      <div className={cn(depth > 0 && 'pl-4')}>
        {key}
        <Leaf value={value} />
      </div>
    );
  const items: [string, unknown][] = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  const summary = Array.isArray(value) ? `[${String(items.length)}]` : `{${String(items.length)}}`;
  if (items.length === 0)
    return (
      <div className={cn(depth > 0 && 'pl-4')}>
        {key}
        <span className="text-ink-muted">{Array.isArray(value) ? 'empty list' : 'empty'}</span>
      </div>
    );
  return (
    <details open={depth < open} className={cn(depth > 0 && 'pl-4')}>
      <summary className="cursor-pointer select-none marker:text-ink-muted">
        {key}
        <span className="text-ink-muted">{summary}</span>
      </summary>
      {items.map(([k, v]) => (
        <Node key={k} name={k} value={v} depth={depth + 1} open={open} />
      ))}
    </details>
  );
}
