/**
 * Public API of @ew/platform/files: files and photos of records in S3-compatible storage (ADR 0046):
 * uploads checked from their content, signed links, and storage that follows the database.
 */
export { FileService, isFileField } from './infrastructure/file-service';
export type { FileChanges, FileLinks, StoredFile } from './infrastructure/file-service';
export { S3Store } from './infrastructure/s3-store';
export type { S3Settings } from './infrastructure/s3-store';
export type { ObjectStore } from './application/object-store';
export { cleanName } from './domain/content';
