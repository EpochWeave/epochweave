/**
 * Public API of @ew/platform/data: storage generated from metadata, and the record repository
 * (validation, optimistic locking, audit trail and outbox in one transaction, tenant isolation).
 */
export { desiredTables, tableName, columnName, SYSTEM_COLUMNS, StorageError } from './domain/storage';
export type { TableSpec, ColumnSpec } from './domain/storage';
export { planDdl } from './domain/ddl';
export type { DdlPlan, DdlStep, ActualTable, ActualColumn } from './domain/ddl';
export { encodeValues, decodeValues, normalizeDecimal } from './domain/values';
export type { FieldValue } from './domain/values';
export { noSuchField, objectModels, withoutFields } from './domain/object-model';
export type { ObjectModel } from './domain/object-model';
export { readCatalog, recordTables, syncSchema } from './infrastructure/schema-sync';
export type { RecordTables } from './infrastructure/schema-sync';
export { tableSpecSchema } from './domain/storage';
export { metadataStorage } from './infrastructure/storage-sync';
export { RecordRepository } from './infrastructure/record-repository';
export { SampleRecords } from './infrastructure/sample-records';
export type { NamedRecord, SamplePlan, UsedSample } from './infrastructure/sample-records';
export { capacityOf, shortageError, takesMore } from './domain/capacity';
export type { CapacityModel, Period, Shortage } from './domain/capacity';
export { CapacityBook } from './infrastructure/capacity-book';
export type { Claimants, FreeResource } from './infrastructure/capacity-book';
export { ExchangeRates, FrankfurterProvider, refreshRates } from './infrastructure/exchange-rates';
export type { RateRow, RateProvider } from './infrastructure/exchange-rates';
export type {
  RecordContext,
  RecordJson,
  ListQuery,
  FilterOp,
  DeletedRecord,
  WriteGuards,
  RecordSave,
  TxReader,
  AggregateQuery,
  AggregateValue,
  FieldPath,
  GroupQuery,
  GroupKey,
  GroupBucket,
  GroupMeasure,
  GroupRow,
} from './infrastructure/record-repository';
export { PersonalViews, PERSONAL_VIEWS_MIGRATIONS } from './infrastructure/personal-views';
export { PersonalDashboards, PERSONAL_DASHBOARDS_MIGRATIONS } from './infrastructure/personal-dashboards';
export type { PersonalDashboard } from './infrastructure/personal-dashboards';
export type { PersonalView } from './infrastructure/personal-views';
