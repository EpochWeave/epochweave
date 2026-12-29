import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { useRead } from './workspace';

export interface Member {
  readonly id: string;
  readonly name: string;
}

/** Your own id, once it is known. */
export function useMe(): string | undefined {
  const { api } = useSession();
  return useQuery({ queryKey: ['me'], queryFn: () => api.me() }).data?.user.id;
}

/** Everyone of the workspace, by name; nobody until they are known. */
export function useMembers(wanted = true): readonly Member[] | undefined {
  const members = useRead<{ user: { id: string; displayName: string } }[]>('members.list', {}, { enabled: wanted });
  return useMemo(
    () => members.data?.map((m) => ({ id: m.user.id, name: m.user.displayName })).sort((a, b) => a.name.localeCompare(b.name)),
    [members.data],
  );
}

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
