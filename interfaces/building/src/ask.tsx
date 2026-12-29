import { Button, cn, Input, Label, ToggleGroup, ToggleGroupItem } from '@ew/ui/components';
import { Part, type RowOf, type ViewProps } from '@ew/ui/interface-kit';
import { useState, type ReactElement } from 'react';
import type manifest from './manifest';

type M = typeof manifest;
export type Unit = RowOf<M>;

/** The three days after today, as they are kept and as people say them. */
function nextDays(today: string): { readonly value: string; readonly label: string }[] {
  return [1, 2, 3].map((n) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return {
      value: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
    };
  });
}

/** The place someone picked, and the form to ask for it. */
export function Ask({
  unit,
  options,
  money,
  sized,
  today,
  send,
}: Pick<ViewProps<M>, 'options' | 'money' | 'today' | 'send'> & { readonly unit: Unit; readonly sized: boolean }): ReactElement {
  const days = nextDays(today);
  const [person, setPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [day, setDay] = useState(days[0]?.value ?? today);
  const [now, setNow] = useState<{ state: 'typing' | 'saving' | 'sent' } | { state: 'failed'; why: string }>({ state: 'typing' });
  const full = person.trim() !== '' && phone.trim() !== '';
  const plural = unit.size === 1 || /\d|²/.test(options.sizeWord) ? '' : 's';

  const ask = (): void => {
    setNow({ state: 'saving' });
    send({ place: unit.id, person: person.trim(), phone: phone.trim(), day }).then(
      () => {
        setNow({ state: 'sent' });
      },
      (e: unknown) => {
        setNow({ state: 'failed', why: e instanceof Error ? e.message : String(e) });
      },
    );
  };

  return (
    <aside aria-label="The place you picked" className="bg-paper px-6 py-8 sm:px-9 lg:pt-16">
      <div className="rise mx-auto flex w-full max-w-sm flex-col">
        <p className={cn('text-[15px] font-medium', unit.free ? 'text-settled' : 'text-ink-muted')}>
          <Part need="free">{unit.free ? 'Free now' : 'Taken'}</Part>
        </p>
        <h2 className="mt-1 text-[40px] font-semibold leading-tight tracking-tight">
          <Part need="name">{unit.name}</Part>
        </h2>
        <p className="mt-3 text-[22px] font-semibold tracking-tight">
          <Part need="price" className="ew-figures">
            {money(unit.price)}
          </Part>{' '}
          <span className="text-[16px] font-normal text-ink-muted">{options.per}</span>
        </p>
        <p className="mt-2 text-[16px] text-ink-muted">
          {sized && unit.size !== undefined ? (
            <>
              <Part need="size">
                {unit.size} {options.sizeWord}
                {plural}
              </Part>
              ,{' '}
            </>
          ) : null}
          <Part need="level">{unit.level === 0 ? 'ground floor' : `floor ${String(unit.level ?? '')}`}</Part>
        </p>
        {now.state === 'sent' ? (
          <div role="status" className="rise mt-8 border-t border-rule pt-6">
            <p className="text-[20px] font-semibold tracking-tight">{days.find((d) => d.value === day)?.label} is requested</p>
            <p className="mt-1 text-[16px] text-ink-muted">
              {person}, we will call {phone} to confirm the time.
            </p>
          </div>
        ) : unit.free ? (
          <form
            className="mt-8 flex flex-col gap-5 border-t border-rule pt-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (full && now.state !== 'saving') ask();
            }}
          >
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Day</span>
              <ToggleGroup
                type="single"
                variant="outline"
                value={day}
                aria-label="Day"
                className="w-full"
                onValueChange={(v) => {
                  if (v) setDay(v);
                }}
              >
                {days.map((d) => (
                  <ToggleGroupItem
                    key={d.value}
                    value={d.value}
                    className="h-11 flex-1 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-ink"
                  >
                    {d.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ask-name">Your name</Label>
              <Input
                id="ask-name"
                autoComplete="name"
                className="h-11 text-base"
                value={person}
                onChange={(e) => {
                  setPerson(e.target.value);
                }}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ask-phone">Phone</Label>
              <Input
                id="ask-phone"
                type="tel"
                autoComplete="tel"
                className="h-11 text-base"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                }}
              />
            </div>
            {now.state === 'failed' ? (
              <p role="alert" className="text-refused">
                {now.why}
              </p>
            ) : null}
            <Button type="submit" disabled={!full || now.state === 'saving'} className="h-13 text-[16px] font-semibold">
              {now.state === 'saving' ? 'Saving…' : options.ask}
            </Button>
          </form>
        ) : (
          <p className="mt-8 border-t border-rule pt-6 text-[16px] text-ink-muted">Pick one with the light on to ask for it.</p>
        )}
      </div>
    </aside>
  );
}
