import { useSyncExternalStore } from 'react';

const query = (): MediaQueryList | undefined =>
  typeof window.matchMedia === 'function' ? window.matchMedia('(width < 40rem)') : undefined;
const listen = (changed: () => void): (() => void) => {
  const q = query();
  q?.addEventListener('change', changed);
  return () => q?.removeEventListener('change', changed);
};

/** Whether the screen is as narrow as a phone's, for what styles alone cannot change. */
export const usePhone = (): boolean => useSyncExternalStore(listen, () => query()?.matches ?? false);
