import { S3Store } from '@ew/platform/files';

export const s3Settings = {
  endpoint: process.env['EW_TEST_S3_URL'] ?? 'http://localhost:58333',
  bucket: 'ew-test',
  region: 'auto',
  accessKeyId: 'ew_dev',
  secretAccessKey: 'ew_dev_secret',
};

/** The S3 server tests share. Keys start with a workspace's id, so tests do not meet. */
export const s3 = new S3Store(s3Settings);
