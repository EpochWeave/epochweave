import type { StoredFile } from '../format/files';
import { ApiError } from './client';

/** Storage gives up on an upload that stands still this long. */
const STALLED_MS = 30_000;
/** How long to wait before each new try of an upload the connection broke. */
const WAITS_MS = [1_000, 4_000, 10_000];

/** The bytes did not arrive. `status`: what storage answered, 0 when nothing did. */
export class SendError extends Error {
  constructor(readonly status: number) {
    super(status === 0 ? 'The connection was lost' : 'The file could not be sent');
    this.name = 'SendError';
  }
}

/** Send a file to its signed link, saying how much has gone. Fetch cannot report that; XMLHttpRequest can. */
function send(url: string, file: Blob, onProgress: (part: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stalled = 0;
    const watch = (): void => {
      window.clearTimeout(stalled);
      stalled = window.setTimeout(() => {
        xhr.abort();
      }, STALLED_MS);
    };
    const stop = (): void => {
      xhr.abort();
    };
    signal.addEventListener('abort', stop);
    xhr.upload.onprogress = (e) => {
      watch();
      if (e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onloadend = () => {
      window.clearTimeout(stalled);
      signal.removeEventListener('abort', stop);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new SendError(xhr.status));
    };
    xhr.open('PUT', url);
    watch();
    xhr.send(file);
  });
}

/** Whether trying again may help: the connection broke or a service was away, not a refusal. */
function passing(e: unknown): boolean {
  if (e instanceof SendError) return true;
  if (e instanceof ApiError) return e.status >= 500 || e.status === 429;
  // fetch() says TypeError when nothing answered.
  return e instanceof TypeError;
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export interface UploadSteps {
  /** Announce the file and get the link its bytes go to. */
  readonly start: () => Promise<{ id: string; upload: string }>;
  /** Have the server check what arrived. Asking twice is safe. */
  readonly finish: (id: string) => Promise<StoredFile>;
  readonly onProgress: (part: number) => void;
  readonly signal: AbortSignal;
}

/** Upload one file, trying again by itself while the connection is what fails. */
export async function upload(file: Blob, { start, finish, onProgress, signal }: UploadSteps): Promise<StoredFile> {
  let announced: { id: string; upload: string } | undefined;
  let sent = false;
  for (let tries = 0; ; tries += 1) {
    try {
      announced ??= await start();
      if (!sent) await send(announced.upload, file, onProgress, signal);
      sent = true;
      return await finish(announced.id);
    } catch (e) {
      const wait = WAITS_MS[tries];
      if (signal.aborted || wait === undefined || !passing(e)) throw e;
      // The link ran out: announce the file again.
      if (e instanceof SendError && e.status === 403) announced = undefined;
      onProgress(0);
      await pause(wait, signal);
      if (signal.aborted) throw e;
    }
  }
}
