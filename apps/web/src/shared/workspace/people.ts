import { useMemo } from 'react';
import { useRead } from './workspace';

/** Members' names and role labels, to say who a task waits on. */
export function usePeople(): { names: ReadonlyMap<string, string>; roles: ReadonlyMap<string, string> } {
  const members = useRead<{ user: { id: string; displayName: string } }[]>('members.list');
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  return useMemo(
    () => ({
      names: new Map((members.data ?? []).map((m) => [m.user.id, m.user.displayName])),
      roles: new Map((roles.data ?? []).map((r) => [r.key, r.label])),
    }),
    [members.data, roles.data],
  );
}
