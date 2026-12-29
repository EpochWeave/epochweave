/** Files and photos of records (WP-47) end to end: commands, Postgres and a real S3 server. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Transformer } from '@napi-rs/image';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import type { FileLinks, ObjectStore, StoredFile } from '@ew/platform/files';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { createPlatform, exportFiles, type Platform } from '../../src';
import { s3, s3Settings } from './storage';

const PASS = 'a long and memorable passphrase';
const NS = 'fixtureshowcase';
const TICKET = `${NS}.ticket`;
const MINUTE = 60_000;
const modules = fileURLToPath(new URL('../../../../../modules/', import.meta.url));
const TAP = readFileSync(`${modules}fixture-showcase/samples/tap.jpg`);
const PDF = Buffer.from('%PDF-1.4\nA delivery note\n%%EOF');

/** The real store, with a switch to make changes fail. */
let broken = false;
const away = (): Promise<never> => Promise.reject(new DomainError('UPSTREAM_FAILED', 'storage is away'));
const store: ObjectStore = {
  uploadLink: (...a) => s3.uploadLink(...a),
  downloadLink: (...a) => s3.downloadLink(...a),
  size: (k) => s3.size(k),
  read: (...a) => s3.read(...a),
  stream: (k) => s3.stream(k),
  write: (...a) => (broken ? away() : s3.write(...a)),
  copy: (...a) => s3.copy(...a),
  remove: (prefix) => (broken ? away() : s3.remove(prefix)),
};
// Links are signed with the real time, so the test clock starts there.
const clock = new FixedClock(new Date());
let t: TestDatabase;
let p: Platform;

interface Person {
  readonly ws: string;
  readonly id: string;
}
const run = <T>(who: Person, name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: who.id };
  return p.bus.execute({ tenantId: who.ws, actor, access: p.access.for(who.ws, actor) }, name, input) as Promise<T>;
};
const failure = async (work: Promise<unknown>): Promise<DomainError> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (e instanceof DomainError) return e;
  throw new Error(`expected a refusal, got ${String(e)}`);
};
let people = 0;
async function owner(name: string): Promise<Person> {
  people += 1;
  const s = await p.identity.signUp({ email: `o${String(people)}@files.test`, password: PASS, displayName: 'Owner', workspaceName: name });
  await p.access.settle();
  const who = { ws: s.tenantId, id: s.session.user.id };
  await run(who, 'metadata.apply', {
    expectedVersion: 0,
    changeSet: { title: 'Install', source: 'user', ops: [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }] },
  });
  return who;
}
async function member(of: Person, role: string): Promise<Person> {
  people += 1;
  const { token } = await run<{ token: string }>(of, 'members.invite', { email: `m${String(people)}@files.test`, role });
  const s = await p.identity.joinByInvitation({ token, displayName: 'Member', password: PASS });
  await p.access.settle();
  return { ws: of.ws, id: s.session.user.id };
}
interface Upload {
  readonly id: string;
  readonly upload: string;
}
const start = (who: Person, field: string, name: string, size: number, record?: string): Promise<Upload> =>
  run(who, 'files.start', { object: TICKET, field, name, size, ...(record !== undefined ? { record } : {}) });
const finish = (who: Person, field: string, id: string): Promise<StoredFile> => run(who, 'files.finish', { object: TICKET, field, id });
async function add(who: Person, field: string, name: string, bytes: Uint8Array, record?: string): Promise<StoredFile> {
  const u = await start(who, field, name, bytes.length, record);
  expect((await fetch(u.upload, { method: 'PUT', body: Buffer.from(bytes) })).status).toBe(200);
  return finish(who, field, u.id);
}
const ticket = (who: Person, values: Record<string, unknown>): Promise<RecordJson> =>
  run(who, 'records.create', { object: TICKET, values: { subject: 'Tap', ...values } });
const links = async (who: Person, ...records: string[]): Promise<Record<string, FileLinks>> =>
  (await run<{ files: Record<string, FileLinks> }>(who, 'files.links', { object: TICKET, records })).files;
/** Let the worker finish everything that is due. */
const work = async (): Promise<void> => {
  while ((await p.files.tick()).handled > 0);
};
const inStorage = async (who: Person, id: string): Promise<string[]> => {
  const parts = ['upload', 'original', 'preview'];
  const sizes = await Promise.all(parts.map((part) => s3.size(`${who.ws}/${id}/${part}`)));
  return parts.filter((_, i) => sizes[i] !== undefined);
};

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: modules,
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-files-test-${randomBytes(6).toString('hex')}`,
    },
    files: { store },
    clock,
  });
}, 120_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('adding and opening', () => {
  it('a document: sent to storage, checked, saved with the record and downloaded under its name', async () => {
    const who = await owner('Documents');
    const file = await add(who, 'papers', 'Delivery note é.PDF', PDF);
    expect(file).toEqual({ id: file.id, name: 'Delivery note é.PDF', type: 'application/pdf', size: PDF.length });
    const saved = await ticket(who, { papers: [{ id: file.id, name: 'a name the server ignores', size: 1 }] });
    expect(saved.values['papers']).toEqual([file]);
    expect((await run<RecordJson>(who, 'records.get', { object: TICKET, id: saved.id })).values['papers']).toEqual([file]);

    const link = (await links(who, saved.id))[file.id];
    expect(link).toMatchObject({ state: 'ready' });
    expect(link?.view).toBeUndefined();
    const got = await fetch(link?.download ?? '');
    expect(got.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''Delivery%20note%20%C3%A9.PDF");
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await got.arrayBuffer())).toEqual(PDF);
  });

  it('files of a field that a role hides are neither linked nor started by its holders', async () => {
    const who = await owner('Hidden');
    await run(who, 'roles.define', {
      role: { key: 'guard', label: 'Guard', grants: { objects: { '*': { read: 'all', update: 'all' }, [TICKET]: { hide: ['papers'] } } } },
    });
    const guard = await member(who, 'guard');
    const file = await add(who, 'papers', 'Pay slip.pdf', PDF);
    const saved = await ticket(who, { papers: [{ id: file.id }] });
    expect(Object.keys(await links(who, saved.id))).toEqual([file.id]);
    expect(await links(guard, saved.id)).toEqual({});
    await expect(start(guard, 'papers', 'x.pdf', 10, saved.id)).rejects.toThrow('has no file field');
  });

  it('a photo: nobody can open it until it was written again, upright and without its location', async () => {
    const who = await owner('Photos');
    expect((await new Transformer(TAP).metadata(true)).exif).toMatchObject({ 'GPS latitude ref': 'S' });
    const file = await add(who, 'photos', 'IMG_0001.jpg', TAP);
    const saved = await ticket(who, { photos: [{ id: file.id }] });
    expect(await links(who, saved.id)).toEqual({ [file.id]: { state: 'processing' } });
    await work();
    const link = (await links(who, saved.id))[file.id];
    for (const url of [link?.view, link?.download, link?.preview]) {
      const seen = await fetch(url ?? '');
      expect(seen.status).toBe(200);
      const bytes = Buffer.from(await seen.arrayBuffer());
      expect((await new Transformer(bytes).metadata(true)).exif ?? {}).toEqual({});
    }
    expect((await fetch(link?.view ?? '')).headers.get('content-disposition')).toMatch(/^inline/);
    expect((await fetch(link?.preview ?? '')).headers.get('content-type')).toBe('image/webp');
    // The raw upload goes once no upload link can put it back.
    expect(await inStorage(who, file.id)).toEqual(['upload', 'original', 'preview']);
    clock.advance(20 * MINUTE);
    await work();
    expect(await inStorage(who, file.id)).toEqual(['original', 'preview']);
    clock.advance(-20 * MINUTE);
  });

  it('a photo waits for storage that is away, however often it is tried', async () => {
    const who = await owner('Outage');
    const file = await add(who, 'photos', 'a.jpg', TAP);
    const saved = await ticket(who, { photos: [{ id: file.id }] });
    broken = true;
    try {
      for (let i = 0; i < 8; i += 1) await expect(p.files.tick()).rejects.toThrow('storage is away');
    } finally {
      broken = false;
    }
    expect(await links(who, saved.id)).toEqual({ [file.id]: { state: 'processing' } });
    await work();
    expect((await links(who, saved.id))[file.id]?.state).toBe('ready');
  });

  it('a link expires, and works for one key only', async () => {
    const who = await owner('Expiry');
    const file = await add(who, 'papers', 'a.pdf', PDF);
    const saved = await ticket(who, { papers: [{ id: file.id }] });
    const url = new URL((await links(who, saved.id))[file.id]?.download ?? '');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.pathname).toBe(`/${s3Settings.bucket}/${who.ws}/${file.id}/original`);
    url.pathname = `/${s3Settings.bucket}/${who.ws}/${file.id}/upload`;
    expect((await fetch(url)).status).toBe(403);
    expect((await fetch(`${s3Settings.endpoint}/${s3Settings.bucket}/${who.ws}/${file.id}/original`)).status).toBe(403);
  });
});

describe('what is refused', () => {
  let who: Person;
  beforeAll(async () => {
    who = await owner('Refusals');
  });

  it('content that is not an allowed type, and it does not stay', async () => {
    const page = Buffer.from('<!doctype html><script>alert(document.cookie)</script>');
    for (const [field, name] of [
      ['photos', 'photo.jpg'],
      ['papers', 'invoice.pdf'],
    ] as const) {
      const u = await start(who, field, name, page.length);
      await fetch(u.upload, { method: 'PUT', body: page });
      expect((await failure(finish(who, field, u.id))).message).toContain(`${name} cannot be added`);
      expect((await failure(finish(who, field, u.id))).code).toBe('NOT_FOUND');
      clock.advance(20 * MINUTE);
      await work();
      clock.advance(-20 * MINUTE);
      expect(await inStorage(who, u.id)).toEqual([]);
    }
    const u = await start(who, 'photos', 'scan.jpg', PDF.length);
    await fetch(u.upload, { method: 'PUT', body: PDF });
    expect((await failure(finish(who, 'photos', u.id))).message).toContain('Use a picture (JPEG, PNG or WebP)');
  });

  it('bytes swapped after the check: the checked copy is what stays', async () => {
    const u = await start(who, 'papers', 'a.pdf', PDF.length);
    await fetch(u.upload, { method: 'PUT', body: PDF });
    await finish(who, 'papers', u.id);
    const swapped = Buffer.alloc(PDF.length, '<');
    expect((await fetch(u.upload, { method: 'PUT', body: swapped })).status).toBe(200);
    const saved = await ticket(who, { papers: [{ id: u.id }] });
    const got = await fetch((await links(who, saved.id))[u.id]?.download ?? '');
    expect(Buffer.from(await got.arrayBuffer())).toEqual(PDF);
  });

  it('more bytes than announced, too large a file, and one that never arrived', async () => {
    const u = await start(who, 'papers', 'a.pdf', 10);
    expect((await fetch(u.upload, { method: 'PUT', body: PDF })).status).toBe(403);
    expect((await failure(finish(who, 'papers', u.id))).message).toContain('has not arrived yet');
    expect((await failure(start(who, 'papers', 'film.pdf', 26 * 1024 * 1024))).message).toContain('larger than 25 MB');
  });

  it('too many files, one twice, a field that holds none, and an import', async () => {
    const files = [];
    for (let i = 0; i < 4; i += 1) files.push(await add(who, 'photos', `${String(i)}.jpg`, TAP));
    const ids = files.map((f) => ({ id: f.id }));
    expect((await failure(ticket(who, { photos: ids }))).message).toBe('Photos takes at most 3 files');
    expect((await failure(ticket(who, { photos: [ids[0], ids[0]] }))).message).toContain('list of uploaded files');
    expect((await failure(ticket(who, { photos: 'photo.jpg' }))).message).toContain('list of uploaded files');
    expect((await failure(start(who, 'subject', 'a.pdf', 5))).message).toContain('no file field "subject"');
    const imported = { object: TICKET, rows: [{ subject: 'A', photos: 'a.jpg' }] };
    expect(await run(who, 'records.import', imported)).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining('cannot be imported') as string }],
    });
    expect(
      (await failure(run(who, 'records.import', { object: TICKET, rows: [{ subject: 'A' }], values: { photos: ids } }))).message,
    ).toContain('cannot be imported');
  });

  it('a file of another record or of another field, and filtering by content', async () => {
    const file = await add(who, 'papers', 'a.pdf', PDF);
    const first = await ticket(who, { papers: [{ id: file.id }] });
    expect((await failure(ticket(who, { papers: [{ id: file.id }] }))).message).toContain('belongs to another record');
    const photo = await add(who, 'photos', 'a.jpg', TAP);
    expect((await failure(ticket(who, { papers: [{ id: photo.id }] }))).code).toBe('VALIDATION_FAILED');
    expect((await run<RecordJson>(who, 'records.get', { object: TICKET, id: first.id })).values['papers']).toEqual([file]);
    const filter = (op: string, value: unknown) =>
      run<{ records: RecordJson[] }>(who, 'records.list', { object: TICKET, filter: [{ field: 'papers', op, value }] });
    expect((await filter('isNull', false)).records.map((r) => r.id)).toContain(first.id);
    expect((await failure(filter('eq', 'x'))).code).toBe('VALIDATION_FAILED');
  });

  it('a damaged picture is marked as unreadable', async () => {
    const file = await add(who, 'photos', 'half.jpg', TAP.subarray(0, 700));
    const saved = await ticket(who, { photos: [{ id: file.id }] });
    await work();
    expect(await links(who, saved.id)).toEqual({ [file.id]: { state: 'failed' } });
  });
});

describe('who may', () => {
  it('follows the record, and an upload belongs to the person who made it', async () => {
    const who = await owner('Rights');
    const viewer = await member(who, 'viewer');
    const client = await member(who, 'client');
    expect((await failure(start(viewer, 'papers', 'a.pdf', 5))).code).toBe('FORBIDDEN');
    const file = await add(who, 'papers', 'a.pdf', PDF);
    // Another person who may create tickets can neither finish nor save it.
    expect((await failure(finish(client, 'papers', file.id))).code).toBe('NOT_FOUND');
    expect((await failure(ticket(client, { papers: [{ id: file.id }] }))).code).toBe('VALIDATION_FAILED');
    const saved = await ticket(who, { papers: [{ id: file.id }] });
    expect((await links(viewer, saved.id))[file.id]?.state).toBe('ready');
    expect((await failure(start(viewer, 'papers', 'b.pdf', 5, saved.id))).code).toBe('FORBIDDEN');

    // A role that reads only its own records gets no links to this one.
    await run(who, 'roles.define', {
      role: { key: 'own', label: 'Own', grants: { objects: { [TICKET]: { read: 'own', create: true, update: 'own' } } } },
    });
    const own = await member(who, 'own');
    expect(await links(own, saved.id)).toEqual({});

    // Deleted: no links to anyone. Restored: the same file again.
    await run(who, 'records.delete', { object: TICKET, id: saved.id, version: saved.version });
    expect(await links(who, saved.id)).toEqual({});
    await run(who, 'records.restore', { object: TICKET, id: saved.id, version: saved.version + 1 });
    expect((await links(who, saved.id))[file.id]?.state).toBe('ready');
  });

  it('stops at the workspace: nothing of another one can be finished, saved or opened', async () => {
    const [a, b] = [await owner('A'), await owner('B')];
    const file = await add(a, 'papers', 'a.pdf', PDF);
    const saved = await ticket(a, { papers: [{ id: file.id }] });
    const loose = await add(a, 'papers', 'b.pdf', PDF);
    expect(await links(b, saved.id)).toEqual({});
    expect((await failure(finish(b, 'papers', loose.id))).code).toBe('NOT_FOUND');
    expect((await failure(ticket(b, { papers: [{ id: loose.id }] }))).code).toBe('VALIDATION_FAILED');
    expect((await t.db.withTenant(b.ws, (c) => c.query('SELECT 1 FROM ew.files'))).rows).toEqual([]);
    // The runtime login cannot queue another workspace's files for deletion, nor read the queue.
    const queue = (prefix: string) => t.db.withTenant(b.ws, (c) => c.query('INSERT INTO ew.file_removals (prefix) VALUES ($1)', [prefix]));
    await expect(queue(`${a.ws}/`)).rejects.toThrow('row-level security');
    await expect(t.db.withTenant(b.ws, (c) => c.query('SELECT * FROM ew.file_removals'))).rejects.toThrow('permission denied');
  });
});

describe('when files go', () => {
  it('taking one off a record deletes it, in the end also when storage was away; a failed save deletes nothing', async () => {
    const who = await owner('Removal');
    const [one, two] = [await add(who, 'papers', 'one.pdf', PDF), await add(who, 'papers', 'two.pdf', PDF)];
    const saved = await ticket(who, { papers: [{ id: one.id }, { id: two.id }] });
    const change = (version: number, values: unknown) =>
      run<RecordJson>(who, 'records.update', { object: TICKET, id: saved.id, version, values });
    expect((await failure(change(99, { papers: null }))).code).toBe('VERSION_CONFLICT');
    expect(Object.keys(await links(who, saved.id)).sort()).toEqual([one.id, two.id].sort());
    const after = await change(saved.version, { papers: [{ id: two.id }] });
    expect(after.values['papers']).toEqual([two]);
    broken = true;
    try {
      await expect(p.files.tick()).rejects.toThrow('storage is away');
      expect(await inStorage(who, one.id)).toContain('original');
    } finally {
      broken = false;
    }
    clock.advance(20 * MINUTE);
    await work();
    clock.advance(-20 * MINUTE);
    expect(await inStorage(who, one.id)).toEqual([]);
    expect(await inStorage(who, two.id)).toEqual(['original']);
    expect((await change(after.version, { papers: null })).values['papers']).toBeNull();
  });

  it('an upload nobody saved goes after a day, and cannot be saved then', async () => {
    const who = await owner('Abandoned');
    const file = await add(who, 'papers', 'a.pdf', PDF);
    clock.advance(23 * 60 * MINUTE);
    await work();
    expect(await inStorage(who, file.id)).toContain('original');
    clock.advance(2 * 60 * MINUTE);
    await work();
    clock.advance(-25 * 60 * MINUTE);
    expect(await inStorage(who, file.id)).toEqual([]);
    expect((await failure(ticket(who, { papers: [{ id: file.id }] }))).message).toContain('not there any more');
  });

  it('deleting the workspace empties its prefix and leaves the others alone', async () => {
    const [a, b] = [await owner('Leaves'), await owner('Stays')];
    const [mine, theirs] = [await add(a, 'papers', 'a.pdf', PDF), await add(b, 'papers', 'b.pdf', PDF)];
    await ticket(a, { papers: [{ id: mine.id }] });
    await ticket(b, { papers: [{ id: theirs.id }] });
    await t.owner.query('UPDATE ew.tenants SET deletion_due_at = now() WHERE id = $1', [a.ws]);
    await t.db.dropTenant(a.ws);
    clock.advance(25 * MINUTE);
    await work();
    clock.advance(-25 * MINUTE);
    expect(await inStorage(a, mine.id)).toEqual([]);
    expect(await inStorage(b, theirs.id)).toContain('original');
  });
});

describe('copies', () => {
  it('sample data brings a photo of its module, and takes it away again', async () => {
    const who = await owner('Samples');
    await run(who, 'sampleData.load');
    await p.sampleData.runNext();
    expect((await run<{ error: string | null }>(who, 'sampleData.status')).error).toBeNull();
    const [sample] = (await run<{ records: RecordJson[] }>(who, 'records.list', { object: TICKET })).records;
    const [photo] = sample?.values['photos'] as StoredFile[];
    expect(photo).toMatchObject({ name: 'tap.jpg', type: 'image/jpeg' });
    expect((await links(who, sample?.id ?? ''))[photo?.id ?? '']?.state).toBe('ready');
    await run(who, 'sampleData.remove');
    await p.sampleData.runNext();
    clock.advance(20 * MINUTE);
    await work();
    clock.advance(-20 * MINUTE);
    expect(await inStorage(who, photo?.id ?? '')).toEqual([]);
  });

  it('a sandbox gets bytes of its own: deleting on one side never touches the other', async () => {
    const who = await owner('Source');
    const [paper, photo] = [await add(who, 'papers', 'a.pdf', PDF), await add(who, 'photos', 'a.jpg', TAP)];
    const saved = await ticket(who, { papers: [{ id: paper.id }], photos: [{ id: photo.id }] });
    await add(who, 'papers', 'loose.pdf', PDF);
    await work();
    const made = await run<{ id: string }>(who, 'sandboxes.create', { name: 'Try', copyRecords: true });
    await p.access.settle();
    const sandbox = { ws: made.id, id: who.id };
    expect((await links(sandbox, saved.id))[paper.id]).toEqual({ state: 'processing' });
    await work();
    expect(await inStorage(sandbox, paper.id)).toEqual(['original']);
    expect(await inStorage(sandbox, photo.id)).toEqual(['original', 'preview']);
    await run(who, 'records.update', { object: TICKET, id: saved.id, version: saved.version, values: { papers: null } });
    await work();
    const link = (await links(sandbox, saved.id))[paper.id]?.download ?? '';
    expect(new URL(link).pathname).toContain(`/${sandbox.ws}/`);
    expect((await fetch(link)).status).toBe(200);
    await run(who, 'sandboxes.delete', { sandbox: sandbox.ws });
    clock.advance(25 * MINUTE);
    await work();
    clock.advance(-25 * MINUTE);
    expect(await inStorage(sandbox, photo.id)).toEqual([]);
    expect(await inStorage(who, photo.id)).toContain('original');
  });

  it('the export takes a picture as it is now, and fails for its reader when storage does', async () => {
    const who = await owner('Pictures');
    const photo = await add(who, 'photos', 'a.jpg', TAP);
    const { id } = await ticket(who, { subject: 'Tap', photos: [{ id: photo.id }] });
    await work();
    const made = await s3.size(`${who.ws}/${photo.id}/original`);
    expect(made).not.toBe(TAP.length);
    expect(Object.keys(unzip(await exported(who)))).toEqual([`Tickets/Tap ${id.slice(-8)}/a.jpg`]);
    const page: Platform['files']['page'] = (...a) => p.files.page(...a);
    await expect(exported(who, { page, stream: () => Promise.reject(new Error('storage is away')) })).rejects.toThrow('storage is away');
    const cut = new ReadableStream<Uint8Array>({
      start: (c) => {
        c.enqueue(PDF);
        c.error(new Error('the line dropped'));
      },
    });
    await expect(exported(who, { page, stream: () => Promise.resolve(cut) })).rejects.toThrow('the line dropped');
  });

  it('the export holds every file of records that are there, in a folder each', async () => {
    const who = await owner('Export');
    const files = [await add(who, 'papers', 'note.pdf', PDF), await add(who, 'papers', 'note.pdf', PDF)];
    const saved = await ticket(who, { subject: 'Tap: kitchen / sink', papers: files.map((f) => ({ id: f.id })) });
    const gone = await ticket(who, { subject: 'Gone', papers: [{ id: (await add(who, 'papers', 'gone.pdf', PDF)).id }] });
    await run(who, 'records.delete', { object: TICKET, id: gone.id, version: gone.version });
    const folder = `Tickets/Tap kitchen sink ${saved.id.slice(-8)}`;
    expect(unzip(await exported(who))).toEqual({ [`${folder}/note.pdf`]: PDF.toString(), [`${folder}/note (2).pdf`]: PDF.toString() });
  });
});

/** What the export sends, read to its end. */
async function exported(who: Person, files: Pick<Platform['files'], 'page' | 'stream'> = p.files): Promise<Buffer> {
  const models = async (id: string) => (await p.workspace(id)).models;
  const out = await exportFiles({ files, records: p.records, models }, { tenantId: who.ws, actor: { type: 'user', id: who.id } });
  const chunks: Buffer[] = [];
  for await (const c of out) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** The entries of a ZIP, read from its central directory. */
function unzip(zip: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let at = zip.readUInt32LE(zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const [method, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)];
    const [name, extra, comment] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    out[zip.toString('utf8', at + 46, at + 46 + name)] = (method === 8 ? inflateRawSync(body) : body).toString();
    at += 46 + name + extra + comment;
  }
  return out;
}
