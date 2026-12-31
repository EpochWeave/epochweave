/**
 * Public API of @ew/platform/data: storage generated from metadata, and the record repository
 * (validation, optimistic locking, audit trail and outbox in one transaction, tenant isolation).
 */
export { desiredTables, StorageError } from './domain/storage';
export { planDdl } from './domain/ddl';
export { encodeValues, decodeValues } from './domain/values';
export { noSuchField, objectModels, withoutFields } from './domain/object-model';
export type { ObjectModel } from './domain/object-model';
export { recordTables, syncSchema } from './infrastructure/schema-sync';
export type { RecordTables } from './infrastructure/schema-sync';
export { tableSpecSchema } from './domain/storage';
export { metadataStorage } from './infrastructure/storage-sync';
export { RecordRepository } from './infrastructure/record-repository';
export { SampleRecords } from './infrastructure/sample-records';
export type { UsedSample } from './infrastructure/sample-records';
export { capacitiesTouching, capacityOf, shortageAmong, shortageError, takesMore } from './domain/capacity';
export type { CapacityModel } from './domain/capacity';
export { CapacityBook } from './infrastructure/capacity-book';
export { ExchangeRates, FrankfurterProvider, refreshRates } from './infrastructure/exchange-rates';
export type { RateRow, RateProvider } from './infrastructure/exchange-rates';
export type {
  RecordContext,
  RecordJson,
  ListQuery,
  WriteGuards,
  RecordSave,
  TxReader,
  FieldPath,
  GroupQuery,
  GroupKey,
  GroupBucket,
  GroupMeasure,
  GroupRow,
} from './infrastructure/record-queries';
export { PersonalViews, PERSONAL_VIEWS_MIGRATIONS } from './infrastructure/personal-views';
export { PersonalDashboards, PERSONAL_DASHBOARDS_MIGRATIONS } from './infrastructure/personal-dashboards';
