/** What a stored file is, decided from its bytes. The name only tells text and CSV apart. */
export interface Recognised {
  readonly type: string;
  readonly extension: string;
  readonly image: boolean;
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const has = (bytes: Uint8Array, expected: readonly number[], at = 0): boolean => expected.every((b, i) => bytes[at + i] === b);

const IMAGES: readonly { matches: (head: Uint8Array) => boolean; type: string; extension: string }[] = [
  { matches: (h) => has(h, [0xff, 0xd8, 0xff]), type: 'image/jpeg', extension: 'jpg' },
  { matches: (h) => has(h, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), type: 'image/png', extension: 'png' },
  { matches: (h) => has(h, ascii('RIFF')) && has(h, ascii('WEBP'), 8), type: 'image/webp', extension: 'webp' },
];

/** The part that makes a ZIP a Word, Excel or PowerPoint file. */
const OFFICE = [
  { part: 'word/document.xml', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx' },
  { part: 'xl/workbook.xml', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx' },
  { part: 'ppt/presentation.xml', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extension: 'pptx' },
] as const;

const TEXT: Readonly<Record<string, string>> = { txt: 'text/plain', csv: 'text/csv' };

/** How much of the start and end of a file `recognise` needs. */
export const HEAD_BYTES = 4096;
export const TAIL_BYTES = 256 * 1024;

/** The type of an allowed file, or undefined for anything else. */
export function recognise(name: string, head: Uint8Array, tail: Uint8Array): Recognised | undefined {
  const image = IMAGES.find((i) => i.matches(head));
  if (image) return { type: image.type, extension: image.extension, image: true };
  if (has(head, ascii('%PDF-'))) return { type: 'application/pdf', extension: 'pdf', image: false };
  if (has(head, [0x50, 0x4b, 0x03, 0x04])) return office(zipEntries(tail));
  const extension = extensionOf(name);
  const type = TEXT[extension];
  return type !== undefined && isPlainText(head) ? { type, extension, image: false } : undefined;
}

function office(entries: readonly string[]): Recognised | undefined {
  const found = entries.includes('[Content_Types].xml') ? OFFICE.find((o) => entries.includes(o.part)) : undefined;
  if (!found || entries.some((e) => /vbaproject|\.bin$/i.test(e))) return undefined;
  return { type: found.type, extension: found.extension, image: false };
}

/** The names in a ZIP's central directory, as far as it lies in the given end of the file. */
function zipEntries(tail: Uint8Array): string[] {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const names: string[] = [];
  let at = tail.findIndex((_, i) => has(tail, [0x50, 0x4b, 0x01, 0x02], i));
  while (at >= 0 && at + 46 <= tail.length && has(tail, [0x50, 0x4b, 0x01, 0x02], at)) {
    const length = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(tail.subarray(at + 46, at + 46 + length)));
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

function isPlainText(head: Uint8Array): boolean {
  let text: string;
  try {
    // The cut at the end of the head may fall inside a character, which streaming allows.
    text = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
  } catch {
    return false;
  }
  // eslint-disable-next-line no-control-regex -- control characters are what tells a program from text
  return !/[\u0000-\u0008\u000e-\u001f]/.test(text) && !/^\s*</.test(text);
}

const extensionOf = (name: string): string => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** A name safe to show and to save under: no folders or control characters, with the extension of what the file is. */
export function cleanName(name: string, extension?: string): string {
  const last = name.normalize('NFC').split(/[/\\]/).at(-1) ?? '';
  // eslint-disable-next-line no-control-regex -- control characters are what is removed
  const plain = last
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim();
  const stem = plain.replace(/\.[a-z0-9]{1,8}$/i, '');
  const kept = extension === undefined ? extensionOf(plain) : extension;
  const same = extensionOf(plain) === kept || (kept === 'jpg' && extensionOf(plain) === 'jpeg');
  if (same && plain !== '') return plain.length <= 200 ? plain : `${stem.slice(0, 190)}.${kept}`;
  return `${stem.slice(0, 190) || 'file'}${kept === '' ? '' : `.${kept}`}`;
}
