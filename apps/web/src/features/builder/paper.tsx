import type { PrintedDocument } from '@ew/shared/contracts';
import { cn, BoxSkeleton, TextSkeleton, times } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';

/** The parts of a page that the form has a place for. */
export type Region = 'heading' | 'party' | 'details' | 'table' | 'totals' | 'notes' | 'signatures' | 'footer';

/** The colours of the PDF. Paper stays white in a dark theme. */
const INK = '#151d2a';
const MUTED = '#5b6472';
const LINE = '#cdd2d9';
/** Points of an A4 page's width, and of its running text: everything on it is sized in proportion. */
const A4 = 595;
const TEXT = 9.5;
const pt = (points: number): string => `${String(points / TEXT)}em`;

/** A page on its way: a sheet of A4 with its heading, who it is for, its lines and its total. */
export function PaperLoading(): ReactElement {
  return (
    <div className="flex aspect-[1/1.414] w-full flex-col gap-8 bg-white p-[8%] text-sm shadow-[0_1px_2px_rgb(21_29_42/0.12),0_12px_32px_rgb(21_29_42/0.10)] [--ew-rule:#e3e6ea]">
      <div className="flex items-start justify-between">
        <BoxSkeleton className="h-10 w-28" />
        <div className="flex flex-col items-end">
          <BoxSkeleton className="h-6 w-32" />
          <TextSkeleton className="w-20" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-8">
        {times(2).map((n) => (
          <div key={n}>
            <TextSkeleton className="w-16 opacity-60" />
            <TextSkeleton className="w-32" />
            <TextSkeleton className="w-24" />
          </div>
        ))}
      </div>
      <div>
        {times(5).map((n) => (
          <div key={n} className="flex justify-between gap-6 border-b border-[#cdd2d9] py-1.5">
            <TextSkeleton className={n === 0 ? 'w-20 opacity-60' : 'w-40'} />
            <TextSkeleton className="w-16" />
          </div>
        ))}
      </div>
      <div className="flex flex-col items-end">
        <TextSkeleton className="w-36" />
        <TextSkeleton className="w-44" />
      </div>
    </div>
  );
}

/** The page a document prints, as the PDF lays it out. The part being edited is marked. */
export function Paper({ page, logo, active }: { page: PrintedDocument; logo: string | null; active: Region | undefined }): ReactElement {
  const accent = page.accent ?? INK;
  const last = page.totals.length - 1;
  const on = (region: Region, children: ReactNode, className?: string): ReactElement => (
    <div
      data-active={active === region || undefined}
      className={cn(
        'rounded-[2px] outline-2 outline-offset-4 outline-transparent transition-[outline-color] duration-200 data-active:outline-primary-line motion-reduce:transition-none',
        className,
      )}
    >
      {children}
    </div>
  );
  return (
    <div className="@container w-full max-w-[640px]">
      <article
        aria-label={`${page.heading} ${page.number}`}
        className="flex flex-col bg-white font-[Roboto,Arial,sans-serif] leading-[1.35] shadow-[0_1px_2px_rgb(21_29_42/0.12),0_12px_32px_rgb(21_29_42/0.10)]"
        style={{
          color: INK,
          fontSize: `calc(100cqw / ${String(A4 / TEXT)})`,
          padding: pt(48),
          minHeight: 'calc(100cqw * 1.414)',
          gap: pt(18),
        }}
      >
        <header className="flex items-start justify-between" style={{ gap: pt(24) }}>
          <div className="min-w-0">
            {logo !== null ? (
              <img
                src={logo}
                alt=""
                className="object-contain object-left"
                style={{ maxWidth: pt(170), maxHeight: pt(60), marginBottom: pt(8) }}
              />
            ) : null}
            <p className="font-bold" style={{ fontSize: pt(13) }}>
              {page.business.name}
            </p>
            {page.business.lines.map((l) => (
              <p key={l} style={{ color: MUTED, fontSize: pt(8.5) }}>
                {l}
              </p>
            ))}
          </div>
          {on(
            'heading',
            <>
              <p className="font-bold" style={{ fontSize: pt(22), color: accent }}>
                {page.heading}
              </p>
              <p style={{ fontSize: pt(11), color: MUTED }}>{page.number}</p>
            </>,
            'shrink-0 text-right',
          )}
        </header>
        {page.party || page.details.length > 0 ? (
          <div className="grid auto-cols-fr grid-flow-col" style={{ gap: pt(24) }}>
            {page.party
              ? on(
                  'party',
                  <>
                    <p style={{ color: MUTED, fontSize: pt(8.5) }}>{page.party.label}</p>
                    <p className="font-bold" style={{ fontSize: pt(11) }}>
                      {page.party.name}
                    </p>
                    {page.party.lines.map((l) => (
                      <p key={l}>{l}</p>
                    ))}
                  </>,
                )
              : null}
            {on(
              'details',
              <dl className="grid grid-cols-[auto_1fr]" style={{ columnGap: pt(8), rowGap: pt(3) }}>
                {page.details.map((x) => (
                  <div key={x.label} className="contents">
                    <dt style={{ color: MUTED }}>{x.label}</dt>
                    <dd>{x.value}</dd>
                  </div>
                ))}
              </dl>,
            )}
          </div>
        ) : null}
        {page.tables.length > 0
          ? on(
              'table',
              page.tables.map((table, n) => (
                <div key={n} style={{ marginTop: n > 0 ? pt(12) : 0 }}>
                  {table.heading !== undefined ? (
                    <p className="font-bold" style={{ fontSize: pt(11) }}>
                      {table.heading}
                    </p>
                  ) : null}
                  <table className="w-full border-collapse">
                    <thead>
                      <tr style={{ borderBottom: `1px solid ${INK}`, fontSize: pt(8.5) }}>
                        {table.columns.map((c, i) => (
                          <th
                            key={i}
                            scope="col"
                            className={cn('font-bold', c.amount ? 'text-right' : 'text-left')}
                            style={{ padding: `${pt(5)} ${pt(4)}` }}
                          >
                            {c.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((r, at) => (
                        <tr key={at} style={{ borderBottom: `1px solid ${LINE}` }}>
                          {r.map((cell, i) => (
                            <td
                              key={i}
                              className={cn('align-top', table.columns[i]?.amount === true && 'whitespace-nowrap text-right')}
                              style={{ padding: `${pt(5)} ${pt(4)}` }}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )),
            )
          : null}
        {page.totals.length > 0
          ? on(
              'totals',
              <dl className="grid grid-cols-[auto_auto] text-right" style={{ columnGap: pt(8) }}>
                {page.totals.map((x, i) => (
                  <div
                    key={x.label}
                    className={cn('col-span-2 grid grid-cols-subgrid', i === last && 'font-bold')}
                    style={
                      i === last ? { borderTop: `1px solid ${accent}`, fontSize: pt(11), paddingTop: pt(3) } : { paddingBottom: pt(3) }
                    }
                  >
                    <dt style={i === last ? {} : { color: MUTED }}>{x.label}</dt>
                    <dd className="whitespace-nowrap">{x.value}</dd>
                  </div>
                ))}
              </dl>,
              'self-end',
            )
          : null}
        {page.notes.length > 0
          ? on(
              'notes',
              page.notes.map((n, i) => (
                <div key={i} style={{ marginBottom: pt(6) }}>
                  {n.label !== undefined ? <p style={{ color: MUTED, fontSize: pt(8.5) }}>{n.label}</p> : null}
                  <p className="whitespace-pre-line">{n.text}</p>
                </div>
              )),
            )
          : null}
        {page.signatures.length > 0
          ? on(
              'signatures',
              <div className="grid auto-cols-fr grid-flow-col" style={{ gap: pt(20), marginTop: pt(26) }}>
                {page.signatures.map((label) => (
                  <p
                    key={label}
                    style={{ borderTop: `1px solid ${INK}`, color: MUTED, fontSize: pt(8.5), paddingTop: pt(4), maxWidth: pt(150) }}
                  >
                    {label}
                  </p>
                ))}
              </div>,
            )
          : null}
        {page.footer !== undefined
          ? on(
              'footer',
              <p className="text-center" style={{ color: MUTED, fontSize: pt(8) }}>
                {page.footer}
              </p>,
              'mt-auto',
            )
          : null}
      </article>
    </div>
  );
}
