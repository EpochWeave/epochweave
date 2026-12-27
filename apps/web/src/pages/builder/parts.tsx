import { Checkbox } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';
import type { Choice } from '../../domain/documents';

/** A titled part of an editor. */
export function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }): ReactElement {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 font-medium">{title}</legend>
      {hint !== undefined ? <p className="-mt-1 text-xs text-ink-muted">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** Several choices, each with a tick. */
export function Ticks({
  choices,
  chosen,
  most = Infinity,
  onChange,
}: {
  choices: readonly Choice[];
  chosen: readonly string[];
  most?: number;
  onChange: (chosen: string[]) => void;
}): ReactElement {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {choices.map((c) => {
        const on = chosen.includes(c.value);
        return (
          <label key={c.value} className="inline-flex items-center gap-1.5 text-sm">
            <Checkbox
              checked={on}
              disabled={!on && chosen.length >= most}
              onCheckedChange={(v) => {
                onChange(v === true ? [...chosen, c.value] : chosen.filter((x) => x !== c.value));
              }}
            />
            {c.label}
          </label>
        );
      })}
    </div>
  );
}
