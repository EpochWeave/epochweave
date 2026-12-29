import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, ToggleGroup, ToggleGroupItem } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { CHOSEN } from './order';
import type { Props } from './pos';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'Clear'];

/** Taking the money: how, how much was given in cash, and the change. */
export function Pay({
  total: asked,
  ways,
  money,
  onSend,
  onClose,
  onNext,
}: Pick<Props, 'money'> & {
  readonly total: number;
  readonly ways: readonly string[];
  readonly onSend: (paid: string) => Promise<void>;
  readonly onClose: () => void;
  readonly onNext: () => void;
}): ReactElement {
  // What is being paid stays as it was, also when the order behind it changes.
  const [total] = useState(asked);
  const [way, setWay] = useState(ways[0] ?? '');
  const [given, setGiven] = useState('');
  const [now, setNow] = useState<{ at: 'choosing' | 'saving' | 'paid' } | { at: 'failed'; why: string }>({ at: 'choosing' });
  const cash = way.toLowerCase() === 'cash';
  const had = Number(given === '' ? 0 : given);
  const finish = (): void => {
    setNow({ at: 'saving' });
    onSend(way).then(
      () => {
        setNow({ at: 'paid' });
      },
      (e: unknown) => {
        setNow({ at: 'failed', why: e instanceof Error ? e.message : String(e) });
      },
    );
  };
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (open || now.at === 'saving') return;
        if (now.at === 'paid') onNext();
        else onClose();
      }}
    >
      <SheetContent className="w-full gap-0 overflow-auto sm:max-w-md">
        <SheetHeader className="p-6 pb-2">
          <SheetTitle className="ew-figures text-[32px] tracking-tight">{money(total)}</SheetTitle>
          <SheetDescription className="text-[15px]">{now.at === 'paid' ? `Paid, ${way}` : 'How are they paying?'}</SheetDescription>
        </SheetHeader>
        {now.at === 'paid' ? (
          <div role="status" className="arrive px-6 pb-6">
            {cash && had > total ? (
              <p className="mt-2 rounded-xl bg-settled-soft p-4 text-lg font-semibold text-settled">Give {money(had - total)} change</p>
            ) : (
              <p className="mt-2 text-lg font-semibold">The sale is saved</p>
            )}
            <Button className="mt-6 h-12 w-full text-base" onClick={onNext}>
              Next customer
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4 px-6 pb-6">
            <ToggleGroup
              type="single"
              variant="outline"
              aria-label="Paid by"
              value={way}
              className="w-full flex-wrap"
              onValueChange={(v) => {
                if (v) setWay(v);
              }}
            >
              {ways.map((w) => (
                <ToggleGroupItem key={w} value={w} className={`h-14 flex-1 text-base ${CHOSEN}`}>
                  {w}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {cash ? (
              <div>
                <p className="flex items-baseline justify-between">
                  <span className="text-ink-muted">Given</span>
                  <span className="ew-figures text-2xl font-semibold">{money(had)}</span>
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {KEYS.map((k) => (
                    <Button
                      key={k}
                      variant="outline"
                      className="h-12 text-lg"
                      onClick={() => {
                        setGiven(k === 'Clear' ? '' : (given + k).slice(0, 8));
                      }}
                    >
                      {k}
                    </Button>
                  ))}
                </div>
                <p className="mt-3 text-ink-muted">
                  {had >= total ? `Change ${money(had - total)}` : `${money(total - had)} still to come`}
                </p>
              </div>
            ) : (
              <p className="text-[15px] text-ink-muted">Make sure the money has arrived before you finish.</p>
            )}
            {now.at === 'failed' ? (
              <p role="alert" className="text-refused">
                {now.why}
              </p>
            ) : null}
            <Button className="h-12 text-base" disabled={now.at === 'saving' || (cash && had < total)} onClick={finish}>
              {now.at === 'saving' ? 'Saving…' : 'Finish'}
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
