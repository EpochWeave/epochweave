import { cn } from '@ew/ui/components';
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';

export const Fitting = createContext<{
  readonly on: boolean;
  readonly at?: string;
  readonly label: (need: string) => string;
  readonly pick: (need: string) => void;
}>({ on: false, label: (need) => need, pick: () => undefined });

/** Marks where a field shows. While fields are being matched, people press it to choose the field. */
export function Part({ need, children, className }: { need: string; children: ReactNode; className?: string }): ReactElement {
  const f = useContext(Fitting);
  if (!f.on) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      aria-label={`${f.label(need)}. Choose the field`}
      onClick={(e) => {
        e.stopPropagation();
        f.pick(need);
      }}
      className={cn(
        className,
        'cursor-pointer rounded-md text-left outline-2 outline-offset-1 outline-dashed',
        f.at === need ? 'bg-attention-soft text-attention outline-solid outline-attention' : 'outline-ink/35 hover:outline-ink',
      )}
    >
      {children ?? 'Not matched'}
    </button>
  );
}
