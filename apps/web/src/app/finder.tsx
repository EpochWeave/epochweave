import { CommandMenu, type CommandMenuItem } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { useSettled } from '../shared/ui/settled';
import { useRead, useWorkspace } from '../shared/workspace/workspace';

interface Hit {
  readonly object: string;
  readonly id: string;
  readonly title: string;
  readonly found?: { readonly label: string; readonly text: string };
}

/** One letter finds almost everything, which helps nobody. */
const LEAST = 2;

/** The search of the whole workspace: records of every kind first, then pages and actions. */
export function Finder({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: readonly CommandMenuItem[];
}): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const query = useSettled(typed.trim(), 200);
  const wanted = open && query.length >= LEAST;
  const asked = useRead<{ hits: Hit[] }>('records.search', { query }, { enabled: wanted });
  const hits = wanted ? (asked.data?.hits ?? []) : [];
  const found = hits.map((h): CommandMenuItem => ({
    id: `record:${h.id}`,
    label: h.title === '' ? 'Untitled' : h.title,
    group: meta.object(h.object)?.props.labelPlural ?? 'Records',
    ...(h.found ? { detail: `${h.found.label}: ${h.found.text}` } : {}),
    run: () => void navigate(`/w/${ws}/o/${h.object}/${h.id}`),
  }));
  return (
    <CommandMenu
      open={open}
      onOpenChange={onOpenChange}
      commands={commands}
      found={found}
      searching={typed.trim().length >= LEAST && (typed.trim() !== query || asked.isFetching)}
      onQuery={setTyped}
      placeholder="Find a record, a page or an action"
    />
  );
}
