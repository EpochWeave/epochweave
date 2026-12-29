import { Button, cn, Input, Label } from '@ew/ui/components';
import { Part, Photo } from '@ew/ui/interface-kit';
import { ArrowLeft, MapPin } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { Props, Row } from './listing';

const DAYS = 6;
/** The days after today, as they are kept and as people say them. */
export function nextDays(today: string): { readonly value: string; readonly week: string; readonly day: string; readonly month: string }[] {
  return Array.from({ length: DAYS }, (_, i) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i + 1);
    const say = (o: Intl.DateTimeFormatOptions): string => d.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
    return {
      value: d.toISOString().slice(0, 10),
      week: say({ weekday: 'short' }),
      day: say({ day: 'numeric' }),
      month: say({ month: 'short' }),
    };
  });
}

/** One of them: its photos, what is known of it, and a form to book it. */
export function Detail({ row: r, onBack, ...p }: Props & { readonly row: Row; readonly onBack?: () => void }): ReactElement {
  const { options, names, money, noun, extra } = p;
  const photos = options.pictures ? (r.cells.photos ?? []) : [];
  const height = onBack ? 'h-[clamp(220px,46vh,440px)]' : 'h-[clamp(200px,34vh,340px)]';
  const known = [
    ...(r.cells.size !== undefined ? [{ key: '~size', label: names['size'] ?? '', value: String(r.cells.size) }] : []),
    ...extra.map((f) => ({ key: f.key, label: f.label, value: r.extra[f.key] ?? '' })),
  ].filter((f) => f.value !== '');
  return (
    <article className={cn('arrive px-4 pt-5 pb-12 sm:px-8', onBack && 'mx-auto max-w-6xl')}>
      {onBack ? (
        <Button variant="ghost" className="-ml-2.5 mb-3" onClick={onBack}>
          <ArrowLeft aria-hidden />
          All {noun.many.toLowerCase()}
        </Button>
      ) : null}
      {photos.length > 0 ? (
        <div className={cn('grid gap-2 overflow-hidden rounded-2xl', photos.length > 2 && 'sm:grid-cols-[2fr_1fr]')}>
          <div className={height}>
            <Photo id={photos[0]} large />
          </div>
          {photos.length > 2 ? (
            <div className={cn('grid grid-rows-2 gap-2 max-sm:hidden', height)}>
              <Photo id={photos[1]} large className="min-h-0" />
              <Photo id={photos[2]} large className="min-h-0" />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="mt-7 grid gap-x-12 gap-y-8 @2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div>
          <h2 className="text-[32px] font-semibold leading-tight tracking-tight">
            <Part need="title">{r.cells.title}</Part>
          </h2>
          {r.cells.place !== undefined ? (
            <p className="mt-1 flex items-center gap-1.5 text-[17px] text-ink-muted">
              <MapPin aria-hidden className="size-4" />
              <Part need="place">{r.cells.place}</Part>
            </p>
          ) : null}
          <p className="mt-5 text-2xl font-semibold">
            <Part need="price" className="ew-figures">
              {money(r.cells.price)}
            </Part>{' '}
            <span className="text-base font-normal text-ink-muted">{options.per}</span>
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3">
            {known.map((f) => (
              <div key={f.key}>
                <dt className="text-[15px] text-ink-muted">{f.label}</dt>
                <dd className="text-[17px] font-medium">{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Book {...p} row={r} />
      </div>
    </article>
  );
}

function Book({ row, options, today, taken, words, send }: Props & { readonly row: Row }): ReactElement {
  const days = nextDays(today);
  const [day, setDay] = useState(days[0]?.value ?? today);
  const [time, setTime] = useState<string>();
  const [person, setPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [now, setNow] = useState<{ at: 'typing' | 'saving' | 'saved' } | { at: 'failed'; why: string }>({ at: 'typing' });
  const gone = (t: string): boolean => taken.some((x) => x['place'] === row.id && x['day'] === day && x['time'] === t);
  const picked = days.find((d) => d.value === day);
  const said = `${picked?.week ?? ''} ${picked?.day ?? ''} ${picked?.month ?? ''}`;

  if (now.at === 'saved')
    return (
      <div role="status" className="arrive self-start rounded-2xl border border-rule p-5">
        <p className="text-xl font-semibold tracking-tight">
          {said} at {time}
        </p>
        <p className="mt-1 text-ink-muted">
          {person.trim()}, your time is kept. We will call {phone.trim()}.
        </p>
      </div>
    );
  const book = (): void => {
    if (time === undefined || now.at === 'saving') return;
    setNow({ at: 'saving' });
    send({ place: row.id, person: person.trim(), phone: phone.trim(), day, time }).then(
      () => {
        setNow({ at: 'saved' });
      },
      (e: unknown) => {
        setNow({ at: 'failed', why: e instanceof Error ? e.message : String(e) });
      },
    );
  };
  return (
    <form
      className="self-start rounded-2xl border border-rule p-5"
      onSubmit={(e) => {
        e.preventDefault();
        book();
      }}
    >
      <h3 className="text-lg font-semibold">{options.button}</h3>
      <div role="group" aria-label="Day" className="mt-4 grid grid-cols-6 gap-1.5">
        {days.map((d) => (
          <button
            key={d.value}
            type="button"
            aria-pressed={d.value === day}
            aria-label={`${d.week} ${d.day} ${d.month}`}
            onClick={() => {
              setDay(d.value);
              setTime(undefined);
            }}
            className={cn(
              'flex h-14 flex-col items-center justify-center rounded-lg text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              d.value === day ? 'bg-primary text-primary-ink' : 'bg-sunken hover:bg-muted',
            )}
          >
            {d.week}
            <span className="text-lg font-semibold leading-tight">{d.day}</span>
          </button>
        ))}
      </div>
      <div role="group" aria-label="Time" className="mt-3 grid grid-cols-3 gap-1.5">
        {words('times').map((t) => (
          <Button
            key={t}
            type="button"
            variant={t === time ? 'default' : 'outline'}
            disabled={gone(t)}
            aria-pressed={t === time}
            className={cn('h-10', gone(t) && 'line-through')}
            onClick={() => {
              setTime(t);
            }}
          >
            {t}
          </Button>
        ))}
      </div>
      <div className="mt-4 grid gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="person">Name</Label>
          <Input
            id="person"
            className="h-10"
            autoComplete="name"
            value={person}
            onChange={(e) => {
              setPerson(e.target.value);
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="phone">Phone</Label>
          <Input
            id="phone"
            type="tel"
            className="h-10"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
            }}
          />
        </div>
      </div>
      {now.at === 'failed' ? (
        <p role="alert" className="mt-3 text-refused">
          {now.why}
        </p>
      ) : null}
      <Button
        type="submit"
        className="mt-5 h-11 w-full text-base"
        disabled={time === undefined || person.trim() === '' || phone.trim() === '' || now.at === 'saving'}
      >
        {now.at === 'saving' ? 'Saving…' : time === undefined ? 'Pick a time' : `${options.button}, ${said} at ${time}`}
      </Button>
    </form>
  );
}
