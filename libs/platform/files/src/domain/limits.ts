/** Limits of file fields (docs/specs/WP-47-files.md). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const PREVIEW_PIXELS = 480;
export const DEFAULT_MAX_FILES = 10;
/** How long an upload link accepts the bytes, and how long a link to a file works at least (twice as long at most). */
export const UPLOAD_SECONDS = 15 * 60;
export const LINK_SECONDS = 5 * 60;
/** An upload nobody saved in a record goes after this long. */
export const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;
