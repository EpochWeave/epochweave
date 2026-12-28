/**
 * Public API of @ew/ui/components: the one component library of EpochWeave.
 *
 * - shadcn/ui parts (MIT, vendored in ./shadcn, see its LICENSE.md), themed by @ew/ui/tokens.
 * - Compositions the app uses everywhere (FormField, OptionSelect, SimpleDialog, ...).
 * - EpochWeave components: LedgerTable, CommandMenu, StatusThread.
 * Screens use these and nothing else, so the interface looks and behaves the same everywhere.
 */
export { cn } from 'cn';
export { formatNumber, formatMoney, formatDate, formatDateTime, formatTime, setDisplayFormats, displayFormats } from './domain/format';
export type { DisplayFormats } from '@ew/shared/contracts';

// shadcn/ui
export * from './shadcn/alert-dialog';
export * from './shadcn/avatar';
export * from './shadcn/badge';
export * from './shadcn/button';
export * from './shadcn/button-group';
export * from './shadcn/chart';
export * from './shadcn/checkbox';
export * from './shadcn/command';
export * from './shadcn/dialog';
export * from './shadcn/dropdown-menu';
export * from './shadcn/empty';
export * from './shadcn/field';
export * from './shadcn/input';
export * from './shadcn/input-group';
export * from './shadcn/kbd';
export * from './shadcn/label';
export * from './shadcn/popover';
export * from './shadcn/progress';
export * from './shadcn/radio-group';
export * from './shadcn/scroll-area';
export * from './shadcn/select';
export * from './shadcn/separator';
export * from './shadcn/sheet';
export * from './shadcn/skeleton';
export * from './shadcn/spinner';
export * from './shadcn/switch';
export * from './shadcn/table';
export { Tabs, TabsContent, TabsList } from './shadcn/tabs';
export * from './shadcn/textarea';
export * from './shadcn/toggle';
export * from './shadcn/toggle-group';
export * from './shadcn/tooltip';

// Compositions
export { ActionGroup, type MainAction } from './components/action-group';
export { TabsTrigger } from './components/tabs';
export {
  ActionItems,
  ActionMenu,
  EmptyState,
  FormField,
  Hint,
  OptionSelect,
  SimpleDialog,
  StatusBadge,
  UiProvider,
  notify,
  useToast,
} from './components/composed';
export type {
  ActionItem,
  ControlProps,
  FormFieldProps,
  Notice,
  OptionSelectProps,
  SelectOption,
  SimpleDialogProps,
} from './components/composed';

// EpochWeave components
export { Mark } from './components/mark';
export { BoxSkeleton, FormSkeleton, Loading, RowsSkeleton, TextSkeleton, skeletonWidth, times } from './components/loading';
export { LedgerTable } from './components/ledger-table';
export type { Column, LedgerTableProps } from './components/ledger-table';
export { CommandMenu, useCommandShortcut } from './components/command-menu';
export type { CommandMenuItem } from './components/command-menu';
export { StatusThread } from './components/status-thread';
export type { ThreadMove, ThreadState, StatusThreadProps } from './components/status-thread';
