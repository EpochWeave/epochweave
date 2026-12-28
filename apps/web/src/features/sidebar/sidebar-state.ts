import { useCallback, useEffect, useState } from 'react';

const OPEN_KEY = 'ew.sidebar';
/** Wide enough for the sidebar with names beside a table; narrower windows start with icons only. */
const WIDE = 1200;

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private windows may refuse: the choice then lasts as long as the page.
  }
}

/** Whether the sidebar shows names or only icons, as this person last chose on this device. Ctrl B changes it. */
export function useSidebarOpen(): { readonly open: boolean; readonly toggle: () => void } {
  const [open, setOpen] = useState(() => {
    const chosen = stored(OPEN_KEY);
    return chosen === null ? window.innerWidth >= WIDE : chosen === 'open';
  });
  const toggle = useCallback(() => {
    setOpen((was) => {
      store(OPEN_KEY, was ? 'icons' : 'open');
      return !was;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return;
      // In a text being written, Ctrl B is bold.
      if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [toggle]);
  return { open, toggle };
}

/** The groups this person folded away in a workspace. The groups themselves are the workspace's. */
export function useFoldedGroups(workspace: string): { readonly folded: ReadonlySet<string>; readonly fold: (group: string) => void } {
  const key = `ew.sidebar.folded.${workspace}`;
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set((stored(key) ?? '').split(' ').filter((g) => g !== '')));
  const fold = useCallback(
    (group: string) => {
      setFolded((was) => {
        const next = new Set(was);
        if (!next.delete(group)) next.add(group);
        store(key, [...next].join(' '));
        return next;
      });
    },
    [key],
  );
  return { folded, fold };
}
