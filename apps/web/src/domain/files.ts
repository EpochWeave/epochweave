import type { FieldProps } from '@ew/shared/contracts';

/** A file as a record holds it. */
export interface StoredFile {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** What `files.links` says of a file: whether it can be opened, and where. */
export interface FileLinks {
  readonly state: 'processing' | 'ready' | 'failed';
  readonly download?: string;
  readonly view?: string;
  readonly preview?: string;
}

/** What a file field's control holds. `waiting`: uploads that have not arrived, so the record cannot be saved yet. */
export interface FilesDraft {
  readonly files: readonly StoredFile[];
  readonly waiting: number;
}

/** Files a field takes when it does not say (the server's limit too). */
const DEFAULT_MAX_FILES = 10;

/** What the file chooser offers. Asking for JPEG makes an iPhone convert its own format. */
export const ACCEPT = {
  image: 'image/jpeg,image/png,image/webp',
  file: '.pdf,.docx,.xlsx,.pptx,.txt,.csv,image/jpeg,image/png,image/webp',
} as const;

export const isFileField = (f: Pick<FieldProps, 'type'>): f is Pick<FieldProps, 'type'> & { type: 'file' | 'image' } =>
  f.type === 'file' || f.type === 'image';

export const maxFiles = (f: Pick<FieldProps, 'maxFiles'>): number => f.maxFiles ?? DEFAULT_MAX_FILES;

/** The files in a record's value; none when it is empty. */
export const filesOf = (value: unknown): readonly StoredFile[] => (Array.isArray(value) ? (value as StoredFile[]) : []);

export const isPicture = (f: Pick<StoredFile, 'type'>): boolean => f.type.startsWith('image/');

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
