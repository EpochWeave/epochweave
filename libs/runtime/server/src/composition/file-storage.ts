import type { S3Settings } from '@ew/platform/files';

/** The file storage settings as the API and the worker read them from the environment. */
interface FileStorageSettings {
  readonly FILES_ENDPOINT?: string | undefined;
  readonly FILES_BUCKET?: string | undefined;
  readonly FILES_REGION: string;
  readonly FILES_ACCESS_KEY_ID?: string | undefined;
  readonly FILES_SECRET_ACCESS_KEY?: string | undefined;
}

/** Where files go, or undefined when none of it is set. Setting only part of it is a mistake, so it is refused. */
export function fileStorage(c: FileStorageSettings): S3Settings | undefined {
  const parts = [c.FILES_ENDPOINT, c.FILES_BUCKET, c.FILES_ACCESS_KEY_ID, c.FILES_SECRET_ACCESS_KEY];
  if (parts.every((p) => p === undefined)) return undefined;
  const [endpoint, bucket, accessKeyId, secretAccessKey] = parts;
  if (endpoint === undefined || bucket === undefined || accessKeyId === undefined || secretAccessKey === undefined)
    throw new Error('File storage needs FILES_ENDPOINT, FILES_BUCKET, FILES_ACCESS_KEY_ID and FILES_SECRET_ACCESS_KEY together');
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: c.FILES_REGION };
}
