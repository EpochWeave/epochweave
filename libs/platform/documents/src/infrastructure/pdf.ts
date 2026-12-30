import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ResizeFit, Transformer } from '@napi-rs/image';
import pdfmake from 'pdfmake';
import type { Column, Content, CustomTableLayout, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { Labelled, PrintedDocument, PrintedTable } from '@ew/shared/contracts';

const fonts = join(dirname(createRequire(import.meta.url).resolve('roboto-fontface/package.json')), 'fonts/roboto');
const REGULAR = join(fonts, 'Roboto-Regular.woff');
const BOLD = join(fonts, 'Roboto-Medium.woff');

pdfmake.setFonts({ Roboto: { normal: REGULAR, bold: BOLD } });
// The renderer draws text and one picture it is given. It reads its fonts and nothing else.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path) => path === REGULAR || path === BOLD);

/** Twice the size it is printed at, so it stays sharp. */
const LOGO_PIXELS = 480;
const INK = '#151d2a';
const MUTED = '#5b6472';
const HAIRLINE = '#d9dde3';
const MARGIN = 48;

/** A word longer than this may be broken anywhere, so it never pushes an amount off the page. */
const LONG_WORD = /[^\s\u200b]{24}(?=[^\s\u200b])/gu;

/** Text the font can print: its own spaces, no control characters, and long words that may be broken. */
const clean = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[\u2007\u2009\u202f]/g, '\u00a0')
    .replace(/[^\P{Cc}\n]/gu, ' ')
    .replace(LONG_WORD, '$&\u200b');

/** Draw a document as an A4 PDF. `logo` is a data URL; one that cannot be read leaves the name in its place. */
export async function drawPdf(document: PrintedDocument, logo: string | null): Promise<Uint8Array> {
  const picture = await readLogo(logo);
  return new Uint8Array(await pdfmake.createPdf(definition(document, picture)).getBuffer());
}

/** The logo as a PNG, whatever format it was saved in: the renderer reads neither WebP nor every PNG. */
async function readLogo(logo: string | null): Promise<string | undefined> {
  const bytes = logo?.split(';base64,')[1];
  if (bytes === undefined) return undefined;
  try {
    const small = new Transformer(Buffer.from(bytes, 'base64')).resize({ width: LOGO_PIXELS, height: LOGO_PIXELS, fit: ResizeFit.Inside });
    return `data:image/png;base64,${(await small.png()).toString('base64')}`;
  } catch {
    return undefined;
  }
}

function definition(d: PrintedDocument, logo: string | undefined): TDocumentDefinitions {
  const accent = d.accent ?? INK;
  return {
    pageSize: 'A4',
    pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN + 16],
    info: { title: clean(`${d.heading} ${d.number}`.trim()), author: clean(d.business.name) },
    defaultStyle: { font: 'Roboto', fontSize: 9.5, color: INK, lineHeight: 1.2 },
    content: [
      top(d, logo, accent),
      who(d),
      ...d.tables.flatMap(table),
      ...totals(d.totals, accent),
      ...d.notes.map(note),
      ...signatures(d.signatures),
    ],
    footer: (page, pages) => ({
      margin: [MARGIN, 12, MARGIN, 0],
      fontSize: 8,
      color: MUTED,
      columns: [
        { width: '*', text: clean(d.footer ?? '') },
        { width: 'auto', text: pages > 1 ? `Page ${String(page)} of ${String(pages)}` : '' },
      ],
    }),
  };
}

function top(d: PrintedDocument, logo: string | undefined, accent: string): Content {
  const name: Content = { text: clean(d.business.name), bold: true, fontSize: 13, margin: [0, logo === undefined ? 0 : 8, 0, 2] };
  return {
    margin: [0, 0, 0, 18],
    columns: [
      {
        width: '*',
        stack: [
          ...(logo !== undefined ? [{ image: logo, fit: [170, 60] as [number, number] }] : []),
          name,
          ...d.business.lines.map((l): Content => ({ text: clean(l), color: MUTED, fontSize: 8.5 })),
        ],
      },
      {
        width: 'auto',
        alignment: 'right',
        stack: [
          { text: clean(d.heading), bold: true, fontSize: 22, color: accent },
          { text: clean(d.number), fontSize: 11, color: MUTED },
        ],
      },
    ],
  };
}

function who(d: PrintedDocument): Content {
  const party: Content[] = d.party
    ? [
        { text: clean(d.party.label), color: MUTED, fontSize: 8.5 },
        { text: clean(d.party.name), bold: true, fontSize: 11 },
        ...d.party.lines.map((l): Content => ({ text: clean(l) })),
      ]
    : [];
  const details: Content =
    d.details.length > 0
      ? {
          layout: tight,
          table: {
            widths: ['auto', '*'],
            body: d.details.map((x) => [{ text: clean(x.label), color: MUTED }, { text: clean(x.value) }]),
          },
        }
      : '';
  const side = (content: Content): Column => ({ width: '*', stack: [content] });
  return { margin: [0, 0, 0, 18], columnGap: 24, columns: d.party ? [side(party), side(details)] : [side(details)] };
}

const title = (text: string): Content => ({ text: clean(text), bold: true, fontSize: 11, margin: [0, 2, 0, 2] });

function table({ heading, columns, rows }: PrintedTable): Content[] {
  const align = (i: number): 'left' | 'right' => (columns[i]?.amount === true ? 'right' : 'left');
  return [
    ...(heading !== undefined ? [title(heading)] : []),
    {
      margin: [0, 0, 0, 10],
      layout: ruled,
      table: {
        headerRows: 1,
        keepWithHeaderRows: 1,
        dontBreakRows: true,
        widths: columns.map((c) => (c.amount ? 'auto' : '*')),
        body: [
          columns.map((c, i) => ({ text: clean(c.label), bold: true, fontSize: 8.5, alignment: align(i) })),
          ...rows.map((r) => r.map((cell, i) => ({ text: clean(cell), alignment: align(i), noWrap: columns[i]?.amount === true }))),
        ],
      },
    },
  ];
}

function totals(list: readonly Labelled[], accent: string): Content[] {
  if (list.length === 0) return [];
  const last = list.length - 1;
  return [
    {
      unbreakable: true,
      margin: [0, 0, 0, 14],
      columns: [
        { width: '*', text: '' },
        {
          width: 'auto',
          layout: { ...tight, hLineWidth: (i: number) => (i === last ? 1 : 0), hLineColor: () => accent },
          table: {
            body: list.map((t, i) => [
              { text: clean(t.label), alignment: 'right', ...(i === last ? { bold: true, fontSize: 11 } : { color: MUTED }) },
              { text: clean(t.value), alignment: 'right', noWrap: true, ...(i === last ? { bold: true, fontSize: 11 } : {}) },
            ]),
          },
        },
      ],
    },
  ];
}

const note = (n: PrintedDocument['notes'][number]): Content => ({
  margin: [0, 4, 0, 6],
  stack: [...(n.label !== undefined ? [{ text: clean(n.label), color: MUTED, fontSize: 8.5 }] : []), { text: clean(n.text) }],
});

function signatures(list: readonly string[]): Content[] {
  if (list.length === 0) return [];
  const line = (label: string): Column => ({
    width: '*',
    stack: [
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 150, y2: 0, lineWidth: 0.7, lineColor: INK }] },
      { text: clean(label), margin: [0, 4, 0, 0], color: MUTED, fontSize: 8.5 },
    ],
  });
  return [{ unbreakable: true, margin: [0, 44, 0, 0], columnGap: 20, columns: list.map(line) }];
}

/** Rows close together, without rules. */
const tight: CustomTableLayout = {
  hLineWidth: () => 0,
  vLineWidth: () => 0,
  paddingLeft: (i) => (i === 0 ? 0 : 10),
  paddingRight: () => 0,
  paddingTop: () => 1.5,
  paddingBottom: () => 1.5,
};

/** A table of lines: a rule under the headings and a hairline under each row. */
const ruled: CustomTableLayout = {
  hLineWidth: (i) => (i === 0 ? 0 : i === 1 ? 1 : 0.5),
  vLineWidth: () => 0,
  hLineColor: (i) => (i === 1 ? INK : HAIRLINE),
  paddingLeft: (i) => (i === 0 ? 0 : 8),
  paddingRight: (i, node) => (i === (node.table.widths?.length ?? 0) - 1 ? 0 : 8),
  paddingTop: () => 5,
  paddingBottom: () => 5,
};
