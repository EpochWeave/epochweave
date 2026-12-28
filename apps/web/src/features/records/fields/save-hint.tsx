import { Button } from '@ew/ui/components';
import type { ReactElement } from 'react';

/** How to finish a change made in place: the keys for a keyboard, buttons under a finger. */
export function SaveHint({
  keys,
  busy,
  onSave,
  onCancel,
}: {
  /** The keys that save, such as "Enter". */
  keys: string;
  busy: boolean;
  onSave: () => void;
  onCancel: () => void;
}): ReactElement {
  return (
    <>
      <p className="text-xs text-ink-faint pointer-coarse:hidden">{keys} saves, Esc cancels</p>
      <div className="hidden gap-2 pointer-coarse:flex">
        <Button disabled={busy} onClick={onSave}>
          Save
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}
