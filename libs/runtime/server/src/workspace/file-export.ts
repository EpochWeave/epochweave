import { PassThrough, Readable, pipeline } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { ZipFile } from 'yazl';
import type { ObjectModel, RecordContext, RecordRepository } from '@ew/platform/data';
import type { FileService } from '@ew/platform/files';

const PAGE = 500;

interface FileExportDeps {
  readonly files: Pick<FileService, 'page' | 'stream'>;
  readonly records: Pick<RecordRepository, 'titles'>;
  readonly models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}

/**
 * Every file of the workspace's records as one ZIP, in a folder per object and record. It is written as
 * it is read: one file at a time comes from storage, when the reader is ready for it.
 */
export async function exportFiles(deps: FileExportDeps, ctx: RecordContext): Promise<Readable> {
  const models = await deps.models(ctx.tenantId);
  const zip = new ZipFile();
  const out = new PassThrough();
  let reading: Readable | undefined;
  // Whichever side stops first, a failed read or a reader who left, stops the other.
  pipeline(zip.outputStream, out, () => reading?.destroy());
  zip.on('error', (e: Error) => out.destroy(e));
  const taken = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const page = await deps.files.page(ctx.tenantId, after, PAGE);
    for (const m of new Set(page.map((f) => models.get(f.object)))) {
      if (!m) continue;
      const mine = page.filter((f) => f.object === m.object.key);
      // Records that were deleted have no title here, and their files are left out.
      const titles = await deps.records.titles(
        ctx,
        m,
        mine.map((f) => f.recordId),
      );
      for (const f of mine) {
        const title = titles[f.recordId];
        if (title === undefined) continue;
        const folder = `${plain(m.object.labelPlural)}/${plain(title) || 'Untitled'} ${f.recordId.slice(-8)}`;
        const path = freePath(taken, folder, f.name);
        zip.addReadStreamLazy(path, { compress: false }, (give) => {
          deps.files.stream(ctx.tenantId, f.id).then(
            (body) => {
              reading = Readable.fromWeb(body as WebStream<Uint8Array>).on('error', (e) => out.destroy(e));
              give(null, reading);
            },
            (e: unknown) => {
              give(e, Readable.from([]));
            },
          );
        });
      }
    }
    after = page.at(-1)?.id;
    if (page.length < PAGE) break;
  }
  zip.end();
  return out;
}

/** A name safe as a folder on any system. */
const plain = (name: string): string =>
  name
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');

function freePath(taken: Set<string>, folder: string, name: string): string {
  const dot = name.lastIndexOf('.');
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let path = `${folder}/${name}`;
  for (let n = 2; taken.has(path.toLowerCase()); n += 1) path = `${folder}/${stem} (${String(n)})${end}`;
  taken.add(path.toLowerCase());
  return path;
}
