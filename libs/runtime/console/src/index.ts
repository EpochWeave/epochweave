/**
 * Public API of @ew/runtime/console: what staff do in the operator console (ADR 0031, 0034). The
 * platform itself reads the switches and announcements they set.
 */
export { CONSOLE_MIGRATIONS, OperatorConsole } from './infrastructure/operator-console';
export { ConsoleAccounts } from './infrastructure/accounts';
export { ConsoleConnectors } from './infrastructure/connectors';
export { ConsoleInterfaces } from './infrastructure/interfaces';
export { PlatformOperations } from './infrastructure/platform-operations';
export { PlatformSwitches, SWITCH_MIGRATIONS } from './infrastructure/switches';
export { ANNOUNCEMENT_MIGRATIONS, Announcements } from './infrastructure/announcements';
