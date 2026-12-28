/** Uploads over a weak connection: what is tried again, and what is not. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/shared/api/client';
import { SendError, upload } from '../src/shared/api/upload';
import { FakeStorage } from './fake-storage';

const FILE = new Blob(['photo']);
const STORED = { id: 'f1', name: 'a.jpg', type: 'image/jpeg', size: 5 };
let storage: FakeStorage;
let start: ReturnType<typeof vi.fn<() => Promise<{ id: string; upload: string }>>>;
let finish: ReturnType<typeof vi.fn<(id: string) => Promise<typeof STORED>>>;
let stop: AbortController;

const run = (): Promise<unknown> => {
  const work = upload(FILE, { start, finish, onProgress: () => undefined, signal: stop.signal }).catch((e: unknown) => e);
  return vi.runAllTimersAsync().then(() => work);
};

beforeEach(() => {
  vi.useFakeTimers();
  storage = new FakeStorage();
  storage.install();
  stop = new AbortController();
  start = vi.fn(() => Promise.resolve({ id: 'f1', upload: 'https://storage.test/f1' }));
  finish = vi.fn(() => Promise.resolve(STORED));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('an upload', () => {
  it('goes on by itself after the connection drops, with the link it has', async () => {
    storage.answers = [0, 503, 200];
    expect(await run()).toEqual(STORED);
    expect(storage.sent).toHaveLength(3);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('asks for a new link when the old one ran out', async () => {
    storage.answers = [403, 200];
    expect(await run()).toEqual(STORED);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('does not send the bytes again when only the answer was lost', async () => {
    finish.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await run()).toEqual(STORED);
    expect(storage.sent).toHaveLength(1);
  });

  it('gives up after three more tries', async () => {
    storage.answers = [0, 0, 0, 0, 200];
    expect(await run()).toBeInstanceOf(SendError);
    expect(storage.sent).toHaveLength(4);
  });

  it('is not tried again when it was refused or stopped', async () => {
    const refusal = new ApiError('VALIDATION_FAILED', 'a.jpg cannot be added', 422);
    finish.mockRejectedValue(refusal);
    expect(await run()).toBe(refusal);
    expect(finish).toHaveBeenCalledTimes(1);
    storage.answers = [0];
    stop.abort();
    expect(await run()).toBeInstanceOf(SendError);
    expect(storage.sent).toHaveLength(2);
  });
});
