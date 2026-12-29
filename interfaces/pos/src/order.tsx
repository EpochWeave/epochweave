import { Button, ToggleGroup, ToggleGroupItem } from '@ew/ui/components';
import type { LineOf } from '@ew/ui/interface-kit';
import { Minus, Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import type manifest from './manifest';
import type { Props, Row } from './pos';

/** A choice filled with the workspace's colour. */
export const CHOSEN = 'data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-ink';

export function Order({
  lines,
  totals,
  money,
  button,
  kinds,
  customer,
  onCustomer,
  said,
  onAdd,
  onPut,
  onPay,
}: Pick<Props, 'money'> & {
  readonly lines: readonly LineOf<typeof manifest>[];
  readonly totals: ReturnType<Props['addUp']>;
  readonly button: string;
  readonly kinds: readonly string[];
  readonly customer: string;
  readonly onCustomer: (kind: string) => void;
  /** What a rule said when it stopped an item. */
  readonly said: string | undefined;
  readonly onAdd: (r: Row) => void;
  readonly onPut: (r: Row, quantity: number) => void;
  readonly onPay: () => void;
}): ReactElement {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {kinds.length > 1 ? (
        <div className="px-5 pt-4 pb-3">
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="Customer"
            value={customer}
            className="w-full"
            onValueChange={(v) => {
              if (v) onCustomer(v);
            }}
          >
            {kinds.map((k) => (
              <ToggleGroupItem key={k} value={k} className={`h-10 flex-1 text-[15px] ${CHOSEN}`}>
                {k}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto px-5">
        {lines.length === 0 ? (
          <p className="py-14 text-center text-ink-muted">Press an item to start.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {lines.map(({ row, quantity }) => (
              <li key={row.id} className="py-3">
                <div className="flex items-start justify-between gap-3 font-medium">
                  <span className="leading-snug">{row.cells.name}</span>
                  <span className="ew-figures shrink-0">{money((row.cells.price ?? 0) * quantity)}</span>
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="outline"
                    aria-label={`One less ${row.cells.name ?? ''}`}
                    onClick={() => {
                      onPut(row, quantity - 1);
                    }}
                  >
                    <Minus aria-hidden />
                  </Button>
                  <span className="ew-figures w-9 text-center font-semibold">{quantity}</span>
                  <Button
                    size="icon"
                    variant="outline"
                    aria-label={`One more ${row.cells.name ?? ''}`}
                    onClick={() => {
                      onAdd(row);
                    }}
                  >
                    <Plus aria-hidden />
                  </Button>
                  <span className="ew-figures ml-2 text-sm text-ink-muted">{money(row.cells.price)} each</span>
                  <span className="flex-1" />
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${row.cells.name ?? ''}`}
                    onClick={() => {
                      onPut(row, 0);
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="border-t border-rule px-5 pt-3 pb-5">
        {said !== undefined ? (
          <p role="alert" className="arrive mb-3 rounded-lg bg-refused-soft px-3 py-2 text-refused">
            {said}
          </p>
        ) : null}
        {totals.extras.length > 0 ? (
          <dl className="text-[15px] text-ink-muted">
            {[{ label: 'Items', amount: totals.items }, ...totals.extras].map((e, i) => (
              <div key={i} className="flex justify-between gap-4 py-0.5">
                <dt>{e.label}</dt>
                <dd className="ew-figures">{e.amount < 0 ? `−${money(-e.amount)}` : money(e.amount)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className="mt-1 mb-4 flex items-baseline justify-between">
          <span className="text-lg font-semibold">Total</span>
          <span className="ew-figures text-[28px] font-semibold tracking-tight">{money(totals.total)}</span>
        </p>
        <Button className="h-13 w-full text-[17px]" disabled={lines.length === 0} onClick={onPay}>
          {button}
        </Button>
      </div>
    </div>
  );
}
