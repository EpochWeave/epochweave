/** Public API of @ew/platform/documents: branded PDFs of records (ADR 0047). */
export { DocumentService, type DocumentAccess, type DocumentDeps, type MadeDocument } from './application/document-service';
export { drawPdf } from './infrastructure/pdf';
export type { PrintedDocument } from './domain/printed';
