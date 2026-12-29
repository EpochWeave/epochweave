import { OptionSelect } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useMe, useMembers } from '../../../shared/workspace/people';

interface Control {
  readonly id: string;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
}
const NOBODY = 'nobody';

/** Choosing someone of the workspace, yourself first. */
export function PersonInput({
  value,
  required,
  onChange,
  control,
}: {
  value: string;
  required: boolean;
  onChange: (id: string) => void;
  control: Control;
}): ReactElement {
  const members = useMembers();
  const me = useMe();
  const mine = members?.filter((m) => m.id === me) ?? [];
  const others = members?.filter((m) => m.id !== me) ?? [];
  // Someone who left stays on the record until another is chosen.
  const gone = value !== '' && members !== undefined && !members.some((m) => m.id === value);
  return (
    <OptionSelect
      {...control}
      value={value === '' ? undefined : value}
      onValueChange={(v) => {
        onChange(v === NOBODY ? '' : v);
      }}
      placeholder="Choose"
      loading={members === undefined}
      options={[
        ...mine.map((m) => ({ value: m.id, label: `${m.name} (me)` })),
        ...others.map((m) => ({ value: m.id, label: m.name })),
        ...(gone ? [{ value, label: 'Someone who left' }] : []),
        ...(!required && value !== '' ? [{ value: NOBODY, label: 'Nobody' }] : []),
      ]}
    />
  );
}
