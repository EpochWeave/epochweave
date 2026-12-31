import { Checkbox, Label } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useRead } from '../../shared/workspace/workspace';

/** Which roles open a report or a shared dashboard. What the figures are made of is protected by each role's own rights, wherever it is shown. */
export function WhoOpens({ roles, onChange }: { roles: readonly string[]; onChange: (roles: string[]) => void }): ReactElement {
  const all = useRead<{ key: string; label: string }[]>('roles.list').data ?? [];
  return (
    <fieldset className="flex flex-col gap-2 text-ink">
      <legend className="mb-1 text-[12.5px] font-medium">Who opens it</legend>
      <p className="text-[12.5px] text-ink-muted">
        {roles.length === 0
          ? 'Everyone. Tick roles to keep it to them.'
          : 'Only these roles, and whoever builds the workspace. Others do not find it, nor what is pinned from it.'}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {all.map((r) => (
          <Label key={r.key} className="flex items-center gap-2 text-sm font-normal">
            <Checkbox
              checked={roles.includes(r.key)}
              onCheckedChange={(v) => {
                onChange(v === true ? [...roles, r.key] : roles.filter((k) => k !== r.key));
              }}
            />
            {r.label}
          </Label>
        ))}
      </div>
    </fieldset>
  );
}
