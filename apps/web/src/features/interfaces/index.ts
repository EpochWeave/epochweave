import { lazy } from 'react';

/** Screens drawn by published interfaces (ADR 0051). What other features may use; the rest is this feature's own. */
export { InterfaceGallery } from './gallery';
/** Loaded when a screen needs it: most screens and workspaces do not. */
export const ScreenInterface = lazy(async () => ({ default: (await import('./interface-page')).InterfacePage }));
export { InterfaceFrame, type Sent } from './frame';
