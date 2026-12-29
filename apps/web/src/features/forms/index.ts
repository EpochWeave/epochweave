import { lazy } from 'react';

/** Forms, and screens anybody may open (ADR 0056). What other features may use; the rest is this feature's own. */
export { FormList } from './form-list';
export const ScreenForm = lazy(async () => ({ default: (await import('./form-page')).FormPage }));
