import { vi } from 'vitest';

/** Object storage as the browser sees it: takes PUTs, and answers each with the next status given (0: the line drops). */
export class FakeStorage {
  readonly sent: { url: string; size: number }[] = [];
  answers: number[] = [];

  install(): void {
    const answer = (url: string, file: Blob): number => {
      this.sent.push({ url, size: file.size });
      return this.answers.shift() ?? 200;
    };
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        status = 0;
        onloadend: (() => void) | undefined;
        readonly upload: { onprogress?: (e: { loaded: number; total: number }) => void } = {};
        private url = '';
        open(_method: string, url: string): void {
          this.url = url;
        }
        send(file: Blob): void {
          queueMicrotask(() => {
            this.upload.onprogress?.({ loaded: 1, total: 2 });
            this.status = answer(this.url, file);
            this.onloadend?.();
          });
        }
        abort(): void {
          this.onloadend?.();
        }
      },
    );
  }
}
