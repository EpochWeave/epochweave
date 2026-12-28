import { Input, cn } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';

/** A name changed in place: click it, type, Enter keeps it, Escape puts it back. */
export function RenameText({
  value,
  label,
  onRename,
  className,
  startOpen = false,
}: {
  value: string;
  label: string;
  onRename: (v: string) => void;
  className?: string;
  startOpen?: boolean;
}): ReactElement {
  const [editing, setEditing] = useState(startOpen);
  const [text, setText] = useState(value);
  if (!editing)
    return (
      <button
        type="button"
        className={cn('rounded px-1 text-left hover:bg-sunken', className)}
        aria-label={`Rename ${label}`}
        onClick={() => {
          setText(value);
          setEditing(true);
        }}
      >
        {value}
      </button>
    );
  return (
    <Input
      autoFocus
      aria-label={`New name for ${label}`}
      value={text}
      className="h-7 w-44"
      onChange={(e) => {
        setText(e.target.value);
      }}
      onBlur={() => {
        if (text.trim() !== '' && text.trim() !== value) onRename(text.trim());
        setEditing(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setText(value);
          setEditing(false);
        }
      }}
    />
  );
}
