import { Button, Progress, cn, BoxSkeleton } from '@ew/ui/components';
import { Camera, Download, FileText, ImageOff, Plus, RotateCw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { describeError } from '../../../shared/api/client';
import { upload } from '../../../shared/api/upload';
import { useQuietCommand, useReads } from '../../../shared/workspace/workspace';
import {
  ACCEPT,
  fileSize,
  filesOf,
  isPicture,
  maxFiles,
  type FileLinks,
  type FilesDraft,
  type StoredFile,
} from '../../../shared/format/files';
import type { FieldInfo } from '../../../shared/metadata/metadata';

/** Links work for at least five minutes; ask again before that. */
const REFRESH_MS = 4 * 60_000;
/** How often to look whether a new picture is ready. */
const PROCESSING_MS = 2_000;
const THUMBS_SHOWN = 3;
/** Records one request asks about (the server's limit). */
const RECORDS_ASKED = 100;

type Links = Readonly<Record<string, FileLinks>>;

/** Links to every file of these records, by file id, kept fresh while on screen. */
export function useFileLinks(object: string, records: readonly string[], enabled = true): Links {
  const pages: string[][] = [];
  for (let at = 0; at < records.length; at += RECORDS_ASKED) pages.push(records.slice(at, at + RECORDS_ASKED));
  const answers = useReads<{ files: Links }>(
    'files.links',
    pages.map((page) => ({ object, records: page })),
    {
      enabled,
      keepPrevious: true,
      every: (d) => (Object.values(d?.files ?? {}).some((l) => l.state === 'processing') ? PROCESSING_MS : REFRESH_MS),
    },
  );
  return Object.assign({}, ...answers.map((a) => a.files)) as Links;
}

/** A small picture, or a mark for a document, a picture that is being prepared and one that cannot be read. */
export function Thumb({
  file,
  link,
  local,
  className,
}: {
  file: Pick<StoredFile, 'type'>;
  link?: FileLinks | undefined;
  local?: string | undefined;
  className?: string;
}): ReactElement {
  const box = cn('grid shrink-0 place-items-center overflow-hidden rounded-[7px] border border-rule bg-sunken text-ink-muted', className);
  const src = link?.preview ?? local;
  if (link?.state === 'failed')
    return (
      <span className={box}>
        <ImageOff aria-hidden className="size-4" />
      </span>
    );
  if (isPicture(file) && src !== undefined) return <img src={src} alt="" loading="lazy" className={cn(box, 'object-cover')} />;
  return (
    <span className={box}>
      {isPicture(file) && link?.state === 'processing' ? (
        <BoxSkeleton className="size-full rounded-none" />
      ) : isPicture(file) && link === undefined ? null : (
        <FileText aria-hidden className="size-4" />
      )}
    </span>
  );
}

/** What to say under a file's name. */
function detail(file: StoredFile, link: FileLinks | undefined): string {
  if (link?.state === 'failed') return 'This picture cannot be read. Remove it and add another.';
  if (link?.state === 'processing') return 'Being prepared…';
  return fileSize(file.size);
}

/** One file: its picture and name, which open it, and what can be done with it. */
function FileRow({
  file,
  link,
  local,
  children,
}: {
  file: StoredFile;
  link?: FileLinks | undefined;
  local?: string | undefined;
  children?: ReactNode;
}): ReactElement {
  const open = link?.view ?? link?.download;
  const body = (
    <>
      <Thumb file={file} link={link} local={local} className="size-11" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-ink group-hover/open:underline">{file.name}</span>
        <span className={cn('text-xs', link?.state === 'failed' ? 'text-refused' : 'text-ink-muted')}>{detail(file, link)}</span>
      </span>
    </>
  );
  return (
    <li className="flex min-w-0 items-center gap-2">
      {open !== undefined ? (
        <a href={open} target="_blank" rel="noreferrer" className="group/open flex min-w-0 flex-1 items-center gap-2.5 rounded-[7px]">
          {body}
        </a>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">{body}</span>
      )}
      {link?.view !== undefined ? (
        <Button asChild variant="ghost" size="icon">
          <a href={link.download} aria-label={`Download ${file.name}`}>
            <Download aria-hidden />
          </a>
        </Button>
      ) : null}
      {children}
    </li>
  );
}

/** A photo as a tile: opens in full, says when it is not ready, and has its own way out in the corner. */
function PhotoTile({
  file,
  link,
  local,
  children,
}: {
  file: StoredFile;
  link?: FileLinks | undefined;
  local?: string | undefined;
  children?: ReactNode;
}): ReactElement {
  const open = link?.view ?? link?.download;
  const src = link?.preview ?? local;
  const note = link !== undefined && link.state !== 'ready' ? detail(file, link) : undefined;
  const picture = (
    <>
      <Thumb file={file} link={link} local={local} className="size-full rounded-lg" />
      <span
        className={
          src === undefined || note !== undefined
            ? 'absolute inset-x-0 bottom-0 truncate rounded-b-lg bg-night/75 px-2 py-1 text-xs text-white'
            : 'sr-only'
        }
      >
        {note ?? file.name}
      </span>
    </>
  );
  return (
    <li className="relative aspect-square min-w-0">
      {open !== undefined ? (
        <a
          href={open}
          target="_blank"
          rel="noreferrer"
          aria-label={file.name}
          className="block size-full rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {picture}
        </a>
      ) : (
        picture
      )}
      {children}
    </li>
  );
}
const TILES = 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-2';
const CORNER = 'absolute right-0 top-0 items-start justify-end p-1 hover:bg-transparent';

/** The files of a record's field, to open. */
export function FilesShown({ object, record, value }: { object: string; record: string; value: unknown }): ReactElement {
  const links = useFileLinks(object, [record], filesOf(value).length > 0);
  const files = filesOf(value);
  const pictures = files.every(isPicture);
  const Item = pictures ? PhotoTile : FileRow;
  return (
    <ul className={pictures ? cn(TILES, 'w-full') : 'flex w-full min-w-0 flex-col gap-2'}>
      {files.map((f) => (
        <Item key={f.id} file={f} link={links[f.id]} />
      ))}
    </ul>
  );
}

/** The first pictures of a field in a list, and how many more there are. */
export function Thumbs({ value, links }: { value: unknown; links: Links }): ReactElement {
  const files = filesOf(value);
  return (
    <span className="flex items-center gap-1">
      {files.slice(0, THUMBS_SHOWN).map((f) => (
        <Thumb key={f.id} file={f} link={links[f.id]} className="size-8" />
      ))}
      {files.length > THUMBS_SHOWN ? <span className="text-xs text-ink-muted">+{files.length - THUMBS_SHOWN}</span> : null}
      <span className="sr-only">{files.map((f) => f.name).join(', ')}</span>
    </span>
  );
}

/** The browser's own file chooser, or the camera of a phone. */
function Picker({
  ref,
  label,
  accept,
  multiple = false,
  camera = false,
  onPick,
}: {
  ref: Ref<HTMLInputElement>;
  label: string;
  accept: string;
  multiple?: boolean;
  camera?: boolean;
  onPick: (files: FileList | null) => void;
}): ReactElement {
  return (
    <input
      ref={ref}
      type="file"
      hidden
      aria-label={label}
      accept={accept}
      multiple={multiple}
      {...(camera ? { capture: 'environment' } : {})}
      onChange={(e) => {
        onPick(e.target.files);
        // Choosing the same file again is a new choice.
        e.target.value = '';
      }}
    />
  );
}

interface Sending {
  readonly key: string;
  readonly file: File;
  readonly part: number;
  /** Why it did not arrive. */
  readonly error: string | undefined;
}

/**
 * Add and remove files. Each goes to storage as soon as it is chosen, with progress; a broken
 * connection is tried again by itself, then by hand. The record holds them once it is saved.
 */
export function FileInput({
  field,
  record,
  value,
  onChange,
  control,
  disabled,
}: {
  field: FieldInfo;
  /** The record they are for; none while it is new. */
  record?: string | undefined;
  value: FilesDraft;
  onChange: (d: FilesDraft) => void;
  control: { readonly id: string; readonly 'aria-label'?: string; readonly 'aria-describedby'?: string; readonly 'aria-invalid'?: boolean };
  disabled?: boolean | undefined;
}): ReactElement {
  const command = useQuietCommand();
  const links = useFileLinks(field.props.object, record !== undefined ? [record] : [], value.files.length > 0);
  const [sending, setSending] = useState<readonly Sending[]>([]);
  const [local, setLocal] = useState<Readonly<Record<string, string>>>({});
  const choose = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const stops = useRef(new Map<string, AbortController>());
  // Uploads end in any order, between renders: the latest value is kept here.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const change = (d: FilesDraft): void => {
    latest.current = d;
    onChange(d);
  };
  const urls = useRef<string[]>([]);
  useEffect(() => {
    const running = stops.current;
    const made = urls.current;
    return () => {
      for (const s of running.values()) s.abort();
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, []);

  const f = field.props;
  const pictures = f.type === 'image';
  const Item = pictures ? PhotoTile : FileRow;
  const accept = ACCEPT[pictures ? 'image' : 'file'];
  const room = maxFiles(f) - value.files.length - sending.length;
  const update = (key: string, patch: Partial<Sending>): void => {
    setSending((x) => x.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  };
  const drop = (key: string): void => {
    stops.current.get(key)?.abort();
    stops.current.delete(key);
    setSending((x) => x.filter((s) => s.key !== key));
  };
  // One after the other: on a weak connection the first photo arrives rather than all of them half.
  const queue = useRef(Promise.resolve());
  const enqueue = (key: string, file: File): void => {
    const stop = new AbortController();
    stops.current.set(key, stop);
    queue.current = queue.current.then(() => (stop.signal.aborted ? undefined : run(key, file, stop)));
  };
  const run = async (key: string, file: File, stop: AbortController): Promise<void> => {
    const target = { object: f.object, field: f.key };
    try {
      const stored = await upload(file, {
        start: () => command('files.start', { ...target, ...(record !== undefined ? { record } : {}), name: file.name, size: file.size }),
        finish: (id) => command('files.finish', { ...target, id }),
        onProgress: (part) => {
          update(key, { part });
        },
        signal: stop.signal,
      });
      if (stop.signal.aborted) return;
      if (isPicture(stored)) {
        const url = URL.createObjectURL(file);
        urls.current.push(url);
        setLocal((x) => ({ ...x, [stored.id]: url }));
      }
      drop(key);
      change({ files: [...latest.current.files, stored], waiting: latest.current.waiting - 1 });
    } catch (e) {
      if (!stop.signal.aborted) update(key, { error: describeError(e), part: 0 });
    }
  };
  const add = (list: FileList | null): void => {
    const chosen = [...(list ?? [])].slice(0, room).map((file) => ({ key: crypto.randomUUID(), file, part: 0, error: undefined }));
    if (chosen.length === 0) return;
    setSending((x) => [...x, ...chosen]);
    change({ ...latest.current, waiting: latest.current.waiting + chosen.length });
    for (const s of chosen) enqueue(s.key, s.file);
  };
  return (
    <div className="flex w-full min-w-0 flex-col gap-2.5">
      {value.files.length + sending.length > 0 ? (
        <ul className={pictures ? TILES : 'flex min-w-0 flex-col gap-2'}>
          {value.files.map((file) => (
            <Item key={file.id} file={file} link={links[file.id]} local={local[file.id]}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={pictures ? CORNER : undefined}

                aria-label={`Remove ${file.name}`}
                disabled={disabled}
                onClick={() => {
                  change({ ...latest.current, files: latest.current.files.filter((x) => x.id !== file.id) });
                }}
              >
                {pictures ? (
                  // The mark is small, so the photo stays in sight; what takes the finger is larger.
                  <span className="grid size-6 place-items-center rounded-full bg-night/75 text-white">
                    <X aria-hidden className="size-3.5" />
                  </span>
                ) : (
                  <X aria-hidden />
                )}
              </Button>
            </Item>
          ))}
          {sending.map((s) => (
            <li key={s.key} className={cn('flex min-w-0 items-center gap-2', pictures && 'col-span-full rounded-lg bg-sunken p-2.5')}>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-medium text-ink">{s.file.name}</span>
                {s.error !== undefined ? (
                  <span role="alert" className="text-xs text-refused">
                    {s.error}
                  </span>
                ) : (
                  <Progress value={Math.round(s.part * 100)} aria-label={`Sending ${s.file.name}`} />
                )}
              </span>
              {s.error !== undefined ? (
                <Button
                  type="button"
                  variant="outline"

                  onClick={() => {
                    update(s.key, { error: undefined });
                    enqueue(s.key, s.file);
                  }}
                >
                  <RotateCw aria-hidden />
                  Try again
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"

                aria-label={`Do not add ${s.file.name}`}
                onClick={() => {
                  drop(s.key);
                  change({ ...latest.current, waiting: latest.current.waiting - 1 });
                }}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {room > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"

            disabled={disabled}
            id={control.id}
            aria-label={`Add ${control['aria-label'] ?? f.label}`}
            aria-describedby={control['aria-describedby']}
            onClick={() => choose.current?.click()}
          >
            <Plus aria-hidden />
            {pictures ? 'Add photos' : 'Add files'}
          </Button>
          {pictures ? (
            // A computer has no camera to open this way; phones and tablets do.
            <Button
              type="button"
              variant="outline"
              className="hidden pointer-coarse:inline-flex"
              disabled={disabled}
              onClick={() => camera.current?.click()}
            >
              <Camera aria-hidden />
              Take photo
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-ink-muted">This field is full. Remove a file to add another.</p>
      )}
      <Picker ref={choose} label={`Choose files for ${f.label}`} accept={accept} multiple={room > 1} onPick={add} />
      {pictures ? <Picker ref={camera} label={`Photo for ${f.label}`} accept={accept} camera onPick={add} /> : null}
    </div>
  );
}
