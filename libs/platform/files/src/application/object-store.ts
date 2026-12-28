/** Where the bytes of files live. Keys are `<workspace>/<file>/<part>`. */
export interface ObjectStore {
  /** A link that accepts exactly `size` bytes for `key`. */
  uploadLink(key: string, size: number, seconds: number): Promise<string>;
  /** A link that sends `key` as the given type, saved under `name` or shown in the page. */
  downloadLink(key: string, as: { readonly type: string; readonly name: string; readonly show: boolean }, seconds: number): Promise<string>;
  /** Its size, or undefined when it is not there. */
  size(key: string): Promise<number | undefined>;
  /** The bytes from `start`, `length` of them; undefined when it is not there. */
  read(key: string, start: number, length: number): Promise<Uint8Array | undefined>;
  stream(key: string): Promise<ReadableStream<Uint8Array>>;
  write(key: string, bytes: Uint8Array, type: string): Promise<void>;
  /** Copy inside the store; false when the source is not there. */
  copy(from: string, to: string): Promise<boolean>;
  /** Delete everything whose key starts with `prefix`. Deleting nothing is fine. */
  remove(prefix: string): Promise<void>;
}
