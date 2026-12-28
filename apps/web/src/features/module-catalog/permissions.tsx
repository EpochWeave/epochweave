import type { ReactElement } from 'react';
import type { ModulePermissionsInfo } from '../../shared/api/client';

/** What a module may do, in words (ADR 0030). */
export function PermissionList({ permissions }: { permissions: ModulePermissionsInfo }): ReactElement {
  const items = [
    ...(permissions.objects.length > 0 ? [`Adds ${permissions.objects.join(', ')}`] : []),
    ...(permissions.changes.length > 0 ? [`Changes other modules: ${permissions.changes.join(', ')}`] : []),
    ...permissions.extensions.map(
      (x) =>
        `Runs its own code at ${x.point}${x.object ? ` on ${x.object}` : ''}${x.reads.length > 0 ? `, reading ${x.reads.join(', ')}` : ''}`,
    ),
    ...(permissions.requires.length > 0 ? [`Needs ${permissions.requires.join(', ')}`] : []),
    ...(permissions.listens.length > 0 ? [`Listens to ${permissions.listens.join(', ')}`] : []),
  ];
  return (
    <ul aria-label="What it may do" className="flex list-disc flex-col gap-1 pl-5 text-[13.5px] text-ink">
      {items.length === 0 ? <li>Nothing beyond its own settings</li> : items.map((i) => <li key={i}>{i}</li>)}
    </ul>
  );
}
