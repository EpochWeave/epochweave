import type { Actor, FieldProps } from '@ew/shared/contracts';
import { jsonb, type Query, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isDomainError, isUuid, uuidv7, type Clock } from '@ew/shared/utils';
import type { ObjectStore } from '../application/object-store';
import { cleanName, HEAD_BYTES, recognise, TAIL_BYTES } from '../domain/content';
import { ABANDONED_AFTER_MS, DEFAULT_MAX_FILES, LINK_SECONDS, MAX_FILE_BYTES, UPLOAD_SECONDS } from '../domain/limits';
import { prepareImage, PREVIEW_TYPE } from './images';

/** A file as the record that holds it names it. */
export interface StoredFile {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** How a file can be opened now. */
export interface FileLinks {
  /** processing: a picture nobody can open yet. failed: a picture that cannot be read. */
  readonly state: 'ready' | 'processing' | 'failed';
  readonly download?: string;
  /** Pictures only: to show in the page. */
  readonly view?: string;
  readonly preview?: string;
}

/** Who does something with files, and in which workspace. */
interface Caller {
  readonly tenantId: string;
  readonly actor: Actor;
}

/** What a record write does to files, once its values are known to be good. */
export interface FileChanges {
  /** The record's values, with each file field as the server writes it. */
  readonly values: Record<string, unknown>;
  /** Runs in the write's own transaction. */
  readonly apply?: (q: Query, recordId: string) => Promise<void>;
}

type FileRow = Pick<TableRow<'ew.files'>, 'id' | 'name' | 'type' | 'size' | 'status' | 'copy_from'>;
const ROW = ['id', 'name', 'type', 'size', 'status', 'copy_from'] as const;

/** How many files one worker turn handles, and how often a failure nobody expected is tried again. */
const TURN = 10;
const MAX_ATTEMPTS = 5;

export const isFileField = (f: Pick<FieldProps, 'type'>): boolean => f.type === 'file' || f.type === 'image';

const folder = (tenantId: string, id: string): string => `${tenantId}/${id}/`;
const keys = (tenantId: string, id: string) => ({
  upload: `${folder(tenantId, id)}upload`,
  original: `${folder(tenantId, id)}original`,
  preview: `${folder(tenantId, id)}preview`,
});

/**
 * Files of records (ADR 0046): uploads checked from their content, attached in the transaction that
 * saves the record, opened through short-lived links, and cleaned out of storage by the worker. The
 * callers check what the person may do with the record.
 */
export class FileService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly store: ObjectStore | undefined,
    private readonly clock: Clock,
  ) {}

  private get storage(): ObjectStore {
    if (!this.store) throw new DomainError('NOT_CONFIGURED', 'File storage is not set up on this server, so files cannot be added');
    return this.store;
  }

  /** Register an upload and give the link its bytes go to. */
  async start(
    ctx: Caller,
    field: FieldProps,
    file: { readonly name: string; readonly size: number },
  ): Promise<{ id: string; upload: string }> {
    if (file.size > MAX_FILE_BYTES)
      throw new DomainError('VALIDATION_FAILED', `${cleanName(file.name)} is larger than ${String(MAX_FILE_BYTES / 1024 / 1024)} MB`);
    const id = uuidv7();
    const upload = await this.storage.uploadLink(keys(ctx.tenantId, id).upload, file.size, UPLOAD_SECONDS);
    await this.register(ctx, field, { id, name: cleanName(file.name), size: file.size });
    return { id, upload };
  }

  /**
   * Decide what an upload is, from its content, and make it a file that can be saved in a record.
   * The check runs on a copy, since the upload link still accepts bytes for a while.
   */
  async finish(ctx: Caller, field: FieldProps, id: string): Promise<StoredFile> {
    const row = await this.db.tx(ctx.tenantId, (q) =>
      q
        .selectFrom('ew.files')
        .select(ROW)
        .where('id', '=', id)
        .where('object', '=', field.object)
        .where('field', '=', field.key)
        .where('record_id', 'is', null)
        .where('created_by', '=', jsonb(ctx.actor))
        .executeTakeFirst(),
    );
    if (!row) throw new DomainError('NOT_FOUND', 'This upload is not there any more; add the file again');
    if (row.type !== null) return stored(row);
    const key = keys(ctx.tenantId, id);
    if ((await this.storage.size(key.upload)) !== Number(row.size)) throw new DomainError('CONFLICT', `${row.name} has not arrived yet`);
    await this.storage.copy(key.upload, key.original);
    return this.accept(ctx.tenantId, field, row);
  }

  /** Store bytes the server has, such as a sample photo of a module, as an upload of the actor. */
  async add(ctx: Caller, field: FieldProps, file: { name: string; bytes: Uint8Array }): Promise<StoredFile> {
    const row = { id: uuidv7(), name: cleanName(file.name) };
    // Apart from a transaction the caller is in: were that undone, this row still says what to clean up.
    return this.db.apart(async () => {
      await this.register(ctx, field, { ...row, size: file.bytes.length });
      await this.storage.write(keys(ctx.tenantId, row.id).original, file.bytes, 'application/octet-stream');
      const accepted = await this.accept(ctx.tenantId, field, row);
      await this.prepare(ctx.tenantId, row.id);
      return accepted;
    });
  }

  private async register(
    ctx: Caller,
    field: FieldProps,
    file: { readonly id: string; readonly name: string; readonly size: number },
  ): Promise<void> {
    await this.db.tx(ctx.tenantId, (q) =>
      q
        .insertInto('ew.files')
        .values({
          tenant_id: ctx.tenantId,
          id: file.id,
          object: field.object,
          field: field.key,
          name: file.name,
          size: String(file.size),
          created_by: jsonb(ctx.actor),
          created_at: this.clock.now(),
        })
        .execute(),
    );
  }

  /** Look at the bytes stored for a file and record what it is, or refuse and remove it. */
  private async accept(tenantId: string, field: FieldProps, row: { readonly id: string; readonly name: string }): Promise<StoredFile> {
    const key = keys(tenantId, row.id);
    const size = (await this.storage.size(key.original)) ?? 0;
    const head = await this.storage.read(key.original, 0, HEAD_BYTES);
    const tail = await this.storage.read(key.original, Math.max(0, size - TAIL_BYTES), TAIL_BYTES);
    const what = head && tail ? recognise(row.name, head, tail) : undefined;
    if (!what || (field.type === 'image' && !what.image)) {
      await this.db.tx(tenantId, (q) => forget(q, tenantId, [row.id], this.linkExpiry()));
      const kinds =
        field.type === 'image'
          ? 'a picture (JPEG, PNG or WebP)'
          : 'a picture (JPEG, PNG, WebP), a PDF, a Word, Excel or PowerPoint file, text or CSV';
      throw new DomainError('VALIDATION_FAILED', `${row.name} cannot be added. Use ${kinds}.`, { field: field.key });
    }
    const name = cleanName(row.name, what.extension);
    await this.db.tx(tenantId, async (q) => {
      await q
        .updateTable('ew.files')
        .set({ name, type: what.type, size: String(size), status: what.image ? 'processing' : 'ready' })
        .where('id', '=', row.id)
        .execute();
      await q.insertInto('ew.file_removals').values({ prefix: key.upload, due_at: this.linkExpiry() }).execute();
    });
    return { id: row.id, name, type: what.type, size };
  }

  /** When no upload link given out until now works any more. */
  private linkExpiry(): Date {
    return new Date(this.clock.now().getTime() + (UPLOAD_SECONDS + 60) * 1000);
  }

  /**
   * Check the files named in a record's values against what is stored, and prepare to attach the new
   * ones and drop the ones left out. `before` holds the record's values when it is changed.
   */
  async changes(
    ctx: Caller,
    fields: readonly FieldProps[],
    values: Readonly<Record<string, unknown>>,
    before: Readonly<Record<string, unknown>> = {},
  ): Promise<FileChanges> {
    const touched = fields.filter((f) => isFileField(f) && f.key in values);
    if (touched.length === 0) return { values: { ...values } };
    const out: Record<string, unknown> = { ...values };
    const added: string[] = [];
    const dropped: string[] = [];
    for (const f of touched) {
      const ids = idsOf(f, values[f.key]);
      const held = new Map(filesIn(before[f.key]).map((x) => [x.id, x]));
      const fresh = ids.filter((id) => !held.has(id));
      const uploads = fresh.length === 0 ? new Map<string, StoredFile>() : await this.uploads(ctx, f, fresh);
      const list = ids.map((id) => held.get(id) ?? uploads.get(id));
      if (list.includes(undefined))
        throw new DomainError('VALIDATION_FAILED', `${f.label}: a file is not there any more, or belongs to another record; add it again`, {
          field: f.key,
        });
      out[f.key] = list.length === 0 ? null : list;
      added.push(...fresh);
      dropped.push(...[...held.keys()].filter((id) => !ids.includes(id)));
    }
    if (added.length + dropped.length === 0) return { values: out };
    return {
      values: out,
      apply: async (q, recordId) => {
        if (added.length > 0) {
          const { numUpdatedRows } = await q
            .updateTable('ew.files')
            .set({ record_id: recordId })
            .where('id', 'in', added)
            .where('record_id', 'is', null)
            .executeTakeFirst();
          if (Number(numUpdatedRows) !== added.length)
            throw new DomainError('CONFLICT', 'A file was saved in another record meanwhile; add it again');
        }
        if (dropped.length > 0) await forget(q, ctx.tenantId, dropped, this.clock.now());
      },
    };
  }

  /** Checked uploads of this person for this field that no record holds yet. */
  private async uploads(ctx: Caller, f: FieldProps, ids: readonly string[]): Promise<Map<string, StoredFile>> {
    const rows = await this.db.tx(ctx.tenantId, (q) =>
      q
        .selectFrom('ew.files')
        .select(ROW)
        .where('id', 'in', [...ids])
        .where('object', '=', f.object)
        .where('field', '=', f.key)
        .where('record_id', 'is', null)
        .where('type', 'is not', null)
        .where('status', '!=', 'failed')
        .where('created_by', '=', jsonb(ctx.actor))
        .execute(),
    );
    return new Map(rows.map((r) => [r.id, stored(r)]));
  }

  /** Links to the files that these fields of the given records hold, by file id. */
  async links(
    tenantId: string,
    object: string,
    recordIds: readonly string[],
    fields: readonly string[],
  ): Promise<Record<string, FileLinks>> {
    if (recordIds.length === 0 || fields.length === 0) return {};
    const rows = await this.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.files')
        .select(ROW)
        .where('field', 'in', [...fields])
        .where('record_id', 'in', [...recordIds])
        .where('object', '=', object)
        .execute(),
    );
    return Object.fromEntries(await Promise.all(rows.map(async (r) => [r.id, await this.linksOf(tenantId, r)] as const)));
  }

  private async linksOf(tenantId: string, r: FileRow): Promise<FileLinks> {
    if (r.status === 'failed') return { state: 'failed' };
    if (r.status !== 'ready' || r.copy_from !== null || r.type === null) return { state: 'processing' };
    const key = keys(tenantId, r.id);
    const download = await this.storage.downloadLink(key.original, { type: r.type, name: r.name, show: false }, LINK_SECONDS);
    if (!r.type.startsWith('image/')) return { state: 'ready', download };
    return {
      state: 'ready',
      download,
      view: await this.storage.downloadLink(key.original, { type: r.type, name: r.name, show: true }, LINK_SECONDS),
      preview: await this.storage.downloadLink(key.preview, { type: PREVIEW_TYPE, name: r.name, show: true }, LINK_SECONDS),
    };
  }

  /** Files that records hold and that can be opened, in pages by id: for exporting them all. */
  async page(tenantId: string, after: string | undefined, limit: number): Promise<(StoredFile & { object: string; recordId: string })[]> {
    const rows = await this.db.tx(tenantId, (q) => {
      let query = q
        .selectFrom('ew.files')
        .select([...ROW, 'object', 'record_id'])
        .where('record_id', 'is not', null)
        .where('status', '=', 'ready');
      if (after !== undefined) query = query.where('id', '>', after);
      return query.orderBy('id').limit(limit).execute();
    });
    return rows.map((r) => ({ ...stored(r), object: r.object, recordId: r.record_id ?? '' }));
  }

  stream(tenantId: string, id: string): Promise<ReadableStream<Uint8Array>> {
    return this.storage.stream(keys(tenantId, id).original);
  }

  /** Delete the files of records that are gone for good. Joins the caller's transaction. */
  async release(tenantId: string, recordIds: readonly string[]): Promise<void> {
    if (recordIds.length === 0) return;
    await this.db.tx(tenantId, async (q) => {
      const rows = await q
        .selectFrom('ew.files')
        .select('id')
        .where('record_id', 'in', [...recordIds])
        .execute();
      await forget(
        q,
        tenantId,
        rows.map((r) => r.id),
        this.clock.now(),
      );
    });
  }

  /** After a workspace's rows were copied: its files wait for the worker to copy their bytes. */
  async copied(from: string, to: string): Promise<void> {
    await this.db.tx(to, async (q) => {
      await q.deleteFrom('ew.files').where('record_id', 'is', null).execute();
      await q.updateTable('ew.files').set({ copy_from: from }).execute();
    });
  }

  /** One worker turn: prepare pictures, copy files of new sandboxes, and empty storage of what is gone. */
  async tick(): Promise<{ readonly handled: number }> {
    if (!this.store) return { handled: 0 };
    let handled = 0;
    const waiting = await this.db.systemDb
      .selectFrom('ew.files')
      .select(['tenant_id', 'id'])
      .where((eb) => eb.or([eb('status', '=', 'processing'), eb('copy_from', 'is not', null)]))
      .orderBy('attempts')
      .orderBy('created_at')
      .limit(TURN)
      .execute();
    for (const f of waiting) if (await this.prepare(f.tenant_id, f.id)) handled += 1;
    handled += await this.dropAbandoned();
    handled += await this.emptyStorage();
    return { handled };
  }

  /**
   * Bring one file to its final state. Its row stays locked meanwhile, so one worker does it; the
   * same keys are written again if that worker stopped before the row was updated.
   */
  private async prepare(tenantId: string, id: string): Promise<boolean> {
    let unexpected: unknown;
    const done = await this.db.systemTx(async (q) => {
      const row = await q
        .selectFrom('ew.files')
        .select([...ROW, 'attempts'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .where((eb) => eb.or([eb('status', '=', 'processing'), eb('copy_from', 'is not', null)]))
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!row) return false;
      const set = (to: { status?: string; attempts?: number; copy_from?: null }) =>
        q.updateTable('ew.files').set(to).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      try {
        if (row.copy_from !== null) await this.copyBytes(row.copy_from, tenantId, row);
        if (row.status === 'processing') await this.writeImage(tenantId, row);
        await set({ status: row.status === 'failed' ? 'failed' : 'ready', copy_from: null });
      } catch (e) {
        const attempts = row.attempts + 1;
        // What is damaged or gone stays so. Storage that is away comes back, however long it takes.
        const lost = isDomainError(e) && (e.code === 'VALIDATION_FAILED' || e.code === 'NOT_FOUND');
        const away = isDomainError(e) && e.code === 'UPSTREAM_FAILED';
        if (lost || (!away && attempts >= MAX_ATTEMPTS)) await set({ status: 'failed', copy_from: null });
        else await set({ attempts });
        if (!lost) unexpected = e;
      }
      return true;
    });
    if (unexpected instanceof Error) throw unexpected;
    return done;
  }

  private async writeImage(tenantId: string, row: FileRow): Promise<void> {
    const key = keys(tenantId, row.id);
    const bytes = await this.storage.read(key.original, 0, MAX_FILE_BYTES);
    if (!bytes || row.type === null) throw new DomainError('NOT_FOUND', 'The picture is not in storage');
    const { original, preview } = await prepareImage(bytes, row.type);
    await this.storage.write(key.preview, preview, PREVIEW_TYPE);
    await this.storage.write(key.original, original, row.type);
  }

  private async copyBytes(from: string, to: string, row: FileRow): Promise<void> {
    const [source, target] = [keys(from, row.id), keys(to, row.id)];
    const parts =
      row.type?.startsWith('image/') === true && row.status === 'ready' ? (['original', 'preview'] as const) : (['original'] as const);
    for (const part of parts)
      if (!(await this.storage.copy(source[part], target[part]))) throw new DomainError('NOT_FOUND', 'The file is not in storage any more');
  }

  private async dropAbandoned(): Promise<number> {
    const old = new Date(this.clock.now().getTime() - ABANDONED_AFTER_MS);
    return this.db.systemTx(async (q) => {
      const rows = await q
        .selectFrom('ew.files')
        .select(['tenant_id', 'id'])
        .where('record_id', 'is', null)
        .where('created_at', '<', old)
        .limit(TURN)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const r of rows) {
        await q.deleteFrom('ew.files').where('tenant_id', '=', r.tenant_id).where('id', '=', r.id).execute();
        await q
          .insertInto('ew.file_removals')
          .values({ prefix: folder(r.tenant_id, r.id), due_at: this.clock.now() })
          .execute();
      }
      return rows.length;
    });
  }

  private async emptyStorage(): Promise<number> {
    return this.db.systemTx(async (q) => {
      const rows = await q
        .selectFrom('ew.file_removals')
        .select(['id', 'prefix'])
        .where('due_at', '<=', this.clock.now())
        .orderBy('due_at')
        .limit(TURN)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const r of rows) {
        await this.storage.remove(r.prefix);
        await q.deleteFrom('ew.file_removals').where('id', '=', r.id).execute();
      }
      return rows.length;
    });
  }
}

/** Remove files' rows and queue what storage holds of them, in the caller's transaction. */
async function forget(q: Query, tenantId: string, ids: readonly string[], due: Date): Promise<void> {
  if (ids.length === 0) return;
  await q
    .deleteFrom('ew.files')
    .where('id', 'in', [...ids])
    .execute();
  await q
    .insertInto('ew.file_removals')
    .values(ids.map((id) => ({ prefix: folder(tenantId, id), due_at: due })))
    .execute();
}

const stored = (r: Pick<FileRow, 'id' | 'name' | 'type' | 'size'>): StoredFile => ({
  id: r.id,
  name: r.name,
  type: r.type ?? '',
  size: Number(r.size),
});

/** The files a stored value holds. */
export function filesIn(value: unknown): StoredFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (x): x is StoredFile =>
      typeof x === 'object' && x !== null && typeof (x as StoredFile).id === 'string' && typeof (x as StoredFile).name === 'string',
  );
}

/** The ids someone sent for a file field: `[{ "id" }]`, each once and no more than the field takes. */
function idsOf(f: FieldProps, value: unknown): string[] {
  const list: unknown[] = value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];
  const ids = list.map((x) => (typeof x === 'object' && x !== null && 'id' in x ? x.id : undefined));
  if (!ids.every((id): id is string => typeof id === 'string' && isUuid(id)) || new Set(ids).size !== ids.length)
    throw new DomainError('VALIDATION_FAILED', `${f.label} must be a list of uploaded files`, { field: f.key });
  const most = f.maxFiles ?? DEFAULT_MAX_FILES;
  if (ids.length > most)
    throw new DomainError('VALIDATION_FAILED', `${f.label} takes at most ${String(most)} ${most === 1 ? 'file' : 'files'}`, {
      field: f.key,
    });
  return ids;
}
