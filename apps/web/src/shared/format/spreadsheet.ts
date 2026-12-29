import { parseCsv } from './csv';

/** Unpacked, a sheet of a few thousand rows is well under this; a file made to fill the memory is not. */
const MOST_BYTES = 60 * 1024 * 1024;

class SheetError extends Error {}
const unreadable = (): SheetError => new SheetError('This file cannot be read. Save it as .xlsx or .csv and choose it again.');

/** The named parts of a zip file, unpacked as text when asked for. */
function unzip(file: ArrayBuffer): (name: string) => Promise<string | undefined> {
  const view = new DataView(file);
  let end = file.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw unreadable();
  const parts = new Map<string, { at: number; size: number; packed: boolean }>();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n -= 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw unreadable();
    const [nameLength, extra, comment] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)];
    const name = new TextDecoder().decode(new Uint8Array(file, at + 46, nameLength));
    parts.set(name, {
      at: view.getUint32(at + 42, true),
      size: view.getUint32(at + 20, true),
      packed: view.getUint16(at + 10, true) === 8,
    });
    at += 46 + nameLength + extra + comment;
  }
  let budget = MOST_BYTES;
  return async (name) => {
    const part = parts.get(name);
    if (!part) return undefined;
    const from = part.at + 30 + view.getUint16(part.at + 26, true) + view.getUint16(part.at + 28, true);
    const bytes = new Uint8Array(file, from, part.size);
    const stream = new Response(bytes).body;
    if (!stream) throw unreadable();
    const reader = (part.packed ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      budget -= value.byteLength;
      if (budget < 0) throw new SheetError('This file is too large to read here. Split it into smaller ones.');
      text += decoder.decode(value, { stream: true });
    }
  };
}

const xml = (text: string): Document => new DOMParser().parseFromString(text, 'application/xml');
const all = (from: Document | Element, tag: string): Element[] => [...from.getElementsByTagNameNS('*', tag)];
/** "AB12" is column 27. */
const columnOf = (ref: string): number => Array.from(ref.replace(/\d+/g, '')).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Built-in number formats of Excel that show a date. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 22, 30, 36, 45, 46, 47, 50, 57, 58]);

/** For each cell style, whether it shows a date. */
function dateStyles(styles: string | undefined): boolean[] {
  if (styles === undefined) return [];
  const doc = xml(styles);
  const custom = new Set(
    all(doc, 'numFmt')
      .filter((f) => /[dy]/i.test((f.getAttribute('formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')))
      .map((f) => Number(f.getAttribute('numFmtId'))),
  );
  const [cells] = all(doc, 'cellXfs');
  return cells
    ? all(cells, 'xf').map((x) => {
        const id = Number(x.getAttribute('numFmtId'));
        return DATE_FORMATS.has(id) || custom.has(id);
      })
    : [];
}

/** Excel counts days from the end of 1899, as if 1900 had been a leap year. */
function dateOf(serial: number): string {
  const at = new Date(Math.round((serial - 25569) * 86_400) * 1000).toISOString();
  return serial % 1 === 0 ? at.slice(0, 10) : at.slice(0, 16).replace('T', ' ');
}

/** The first sheet of an Excel workbook, cell by cell as text. Dates are year first, numbers without grouping. */
async function readWorkbook(file: ArrayBuffer): Promise<string[][]> {
  const part = unzip(file);
  const [workbook, links, strings, styles] = await Promise.all([
    part('xl/workbook.xml'),
    part('xl/_rels/workbook.xml.rels'),
    part('xl/sharedStrings.xml'),
    part('xl/styles.xml'),
  ]);
  if (workbook === undefined || links === undefined) throw unreadable();
  const sheet = all(xml(workbook), 'sheet').find((s) => (s.getAttribute('state') ?? 'visible') === 'visible');
  const id = [...(sheet?.attributes ?? [])].find((a) => a.localName === 'id' && a.name !== 'sheetId')?.value;
  const target = all(xml(links), 'Relationship')
    .find((r) => r.getAttribute('Id') === id)
    ?.getAttribute('Target');
  const text = target ? await part(target.startsWith('/') ? target.slice(1) : `xl/${target}`) : undefined;
  if (text === undefined) throw unreadable();
  // Rich text comes in pieces; how it is read aloud (rPh) is not part of it.
  const plain = (e: Element): string =>
    all(e, 't')
      .filter((t) => t.parentElement?.localName !== 'rPh')
      .map((t) => t.textContent)
      .join('');
  const shared = strings === undefined ? [] : all(xml(strings), 'si').map(plain);
  const dates = dateStyles(styles);
  const rows: string[][] = [];
  for (const row of all(xml(text), 'row')) {
    const cells: string[] = [];
    for (const c of all(row, 'c')) {
      // Some programs leave out that a cell is a number, others say so.
      const kind = c.getAttribute('t') ?? 'n';
      const [v] = all(c, 'v');
      const raw = v?.textContent ?? '';
      const at = c.hasAttribute('r') ? columnOf(c.getAttribute('r') ?? '') : cells.length;
      const value =
        kind === 's'
          ? (shared[Number(raw)] ?? '')
          : kind === 'inlineStr'
            ? plain(c)
            : kind === 'b'
              ? raw === '1'
                ? 'Yes'
                : 'No'
              : kind === 'e'
                ? ''
                : raw !== '' && kind === 'n' && dates[Number(c.getAttribute('s'))] === true
                  ? dateOf(Number(raw))
                  : raw !== '' && kind === 'n'
                    ? // 0.1 + 0.2 is kept as 0.30000000000000004; people see 0.3.
                      String(Number(Number(raw).toPrecision(15)))
                    : raw;
      while (cells.length < at) cells.push('');
      cells[at] = value;
    }
    if (cells.some((x) => x.trim() !== '')) rows.push(cells);
  }
  return rows;
}

/** Rows of a file people keep a list in: an Excel workbook (its first sheet) or a CSV file. */
export async function readSheet(file: File): Promise<string[][]> {
  const bytes = await file.arrayBuffer();
  const start = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (start[0] === 0x50 && start[1] === 0x4b) return readWorkbook(bytes);
  // The Excel format from before 2007.
  if (start[0] === 0xd0 && start[1] === 0xcf) throw unreadable();
  return parseCsv(new TextDecoder().decode(bytes));
}
