import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** For tests: what each page of a PDF says, line by line from top to bottom, each line from left to right. */
export async function readPdf(bytes: Uint8Array): Promise<string[][]> {
  // The reader takes the bytes over, so it gets its own.
  const pdf = await getDocument({ data: bytes.slice(), useSystemFonts: false, verbosity: 0 }).promise;
  const pages: string[][] = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    const lines = new Map<number, { x: number; text: string }[]>();
    for (const item of items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const [x, y] = [item.transform[4] as number, item.transform[5] as number];
      const at = [...lines.keys()].find((k) => Math.abs(k - y) < 2) ?? y;
      lines.set(at, [...(lines.get(at) ?? []), { x, text: item.str }]);
    }
    pages.push(
      [...lines]
        .sort(([a], [b]) => b - a)
        .map(([, parts]) =>
          parts
            .sort((a, b) => a.x - b.x)
            .map((p) => p.text.trim())
            .join(' ')
            .replace(/\s/g, ' '),
        ),
    );
  }
  return pages;
}
