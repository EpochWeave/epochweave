import { describe, expect, it } from 'vitest';
import { cleanName, recognise } from '../../src/domain/content';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const from = (...parts: (number[] | string)[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...bytes(p)] : p)));
/** The end of a ZIP holding these entries: its central directory. */
const zip = (...names: string[]): Uint8Array =>
  from(
    [0x50, 0x4b, 0x03, 0x04],
    'data',
    ...names.flatMap((n) => [[0x50, 0x4b, 1, 2, ...Array<number>(24).fill(0), n.length, 0, ...Array<number>(16).fill(0)], n]),
  );
const what = (name: string, content: Uint8Array): string | undefined => recognise(name, content, content)?.type;

describe('what a file is', () => {
  it('comes from its content, whatever its name says', () => {
    expect(what('scan.exe', from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(what('x.txt', from([0x89], 'PNG\r\n', [0x1a, 0x0a]))).toBe('image/png');
    expect(what('x', from('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('image/webp');
    expect(what('note.jpg', bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(what('prices.csv', bytes('item,price\nTent,1500\nCafé,20'))).toBe('text/csv');
    expect(what('a.zip', zip('[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml'))).toMatch(/spreadsheetml\.sheet$/);
    expect(what('b.docx', zip('[Content_Types].xml', 'word/document.xml'))).toMatch(/wordprocessingml\.document$/);
  });

  it.each([
    ['a page called photo.jpg', 'photo.jpg', bytes('<!doctype html><script>alert(1)</script>')],
    ['a page called notes.txt', 'notes.txt', bytes('  <html>')],
    ['an SVG', 'logo.svg', bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a script', 'run.js', bytes('fetch("/v1")')],
    ['a Windows program', 'setup.txt', from('MZ', [0x90, 0, 3, 0])],
    ['a Linux program', 'x.csv', from([0x7f], 'ELF', [2, 1, 1, 0])],
    ['an archive', 'files.docx', zip('readme.md')],
    ['a document with macros', 'invoice.docx', zip('[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin')],
    ['an old Office file', 'old.doc', from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
    ['text that is not UTF-8', 'x.txt', from([0xc3, 0x28, 0xa0])],
    ['nothing', 'empty.pdf', new Uint8Array()],
  ])('refuses %s', (_, name, content) => {
    expect(what(name, content)).toBeUndefined();
  });

  it('reads text cut in the middle of a character', () => {
    expect(what('swahili.txt', bytes('Mama é').subarray(0, 6))).toBe('text/plain');
  });
});

describe('names', () => {
  it.each([
    ['../../etc/passwd', undefined, 'passwd'],
    ['C:\\Photos\\tent.jpeg', 'jpg', 'tent.jpeg'],
    ['photo.png.exe', 'png', 'photo.png.png'],
    ['picture', 'jpg', 'picture.jpg'],
    ['Zoë’s tent (2).JPG', 'jpg', 'Zoë’s tent (2).JPG'],
    ['a\r\nb"c<d>.pdf', 'pdf', 'abcd.pdf'],
    ['...', 'pdf', 'file.pdf'],
  ])('%j becomes %3$j', (given, extension, expected) => {
    expect(cleanName(given, extension)).toBe(expected);
  });

  it('are never too long to save', () => {
    expect(cleanName(`${'x'.repeat(400)}.pdf`, 'pdf')).toHaveLength(194);
  });
});
