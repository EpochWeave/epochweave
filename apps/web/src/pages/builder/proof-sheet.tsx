import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, Tabs, TabsList, TabsTrigger, cn } from '@ew/ui/components';
import { useState, type ReactElement, type ReactNode } from 'react';

/**
 * An editor beside what it makes: the form on the left, its effect on the right, both in view. On a small
 * screen they are two tabs, and `brief` keeps the outcome in sight under the form.
 */
export function ProofSheet({
  title,
  description,
  proofName,
  proof,
  brief,
  footer,
  children,
  onClose,
}: {
  title: string;
  description: string;
  /** What the right side shows, such as "Page". */
  proofName: string;
  proof: ReactNode;
  brief?: ReactNode;
  footer: ReactNode;
  children: ReactNode;
  onClose: () => void;
}): ReactElement {
  const [side, setSide] = useState<'form' | 'proof'>('form');
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl data-[side=right]:lg:max-w-[min(1160px,94vw)]"
      >
        <SheetHeader className="gap-1 border-b border-hairline px-6 py-4 pr-14">
          <SheetTitle className="text-lg font-semibold tracking-tight">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
          <Tabs
            value={side}
            onValueChange={(v) => {
              setSide(v === 'proof' ? 'proof' : 'form');
            }}
            className="pt-2 lg:hidden"
          >
            <TabsList aria-label="Show" className="h-auto! w-full">
              <TabsTrigger value="form">Edit</TabsTrigger>
              <TabsTrigger value="proof">{proofName}</TabsTrigger>
            </TabsList>
          </Tabs>
        </SheetHeader>
        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,27rem)_minmax(0,1fr)]">
          <div className={cn('flex min-h-0 flex-col gap-6 overflow-y-auto px-6 py-5', side === 'proof' && 'max-lg:hidden')}>{children}</div>
          <section
            aria-label={proofName}
            className={cn(
              'flex min-h-0 flex-col gap-4 overflow-y-auto border-hairline bg-ground px-6 py-5 lg:border-l lg:px-8',
              side === 'form' && 'max-lg:hidden',
            )}
          >
            {proof}
          </section>
        </div>
        {brief !== undefined && side === 'form' ? (
          <div className="border-t border-hairline bg-ground px-6 py-2.5 lg:hidden">{brief}</div>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline px-6 py-3.5">{footer}</div>
      </SheetContent>
    </Sheet>
  );
}
