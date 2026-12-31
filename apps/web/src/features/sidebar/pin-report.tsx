import { Button, DropdownMenuItem, Hint, cn, useToast } from '@ew/ui/components';
import { Pin, PinOff } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../shared/api/client';
import { useEditMode } from '../../shared/workspace/edit-mode';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { isPinned, navigationElements, pinReport, unpinReport } from './domain/navigation';

interface Pinning {
  readonly pinned: boolean;
  readonly busy: boolean;
  readonly toggle: () => void;
}

/** Keeps a report or shared dashboard in everyone's sidebar; nothing for who may not arrange it. */
function usePinning(report: string): Pinning | undefined {
  const { meta, can } = useWorkspace();
  const edit = useEditMode();
  const toast = useToast();
  const save = useWrite<{ id: string; props: { elements: unknown }; expectedVersion: number }>('navigation.save');
  const name = meta.report(report)?.props.name;
  if (name === undefined || !can('manageViews') || edit.target !== undefined) return undefined;
  const pinned = isPinned(meta, report);
  return {
    pinned,
    busy: save.isPending,
    toggle: () => {
      const now = navigationElements(meta);
      save.mutate(
        {
          id: 'navigation:workspace',
          props: { elements: pinned ? unpinReport(meta, now, report) : pinReport(now, report) },
          expectedVersion: meta.version,
        },
        {
          onSuccess: () => {
            toast({ tone: 'settled', message: pinned ? `${name} is no longer in the sidebar` : `${name} is in the sidebar for everyone` });
          },
          onError: (e) => {
            toast({ tone: 'refused', message: describeError(e) });
          },
        },
      );
    },
  };
}

const words = (pinned: boolean): string => (pinned ? 'Unpin from sidebar' : 'Pin to sidebar');

/** In the menu of a report or dashboard. */
export function PinMenuItem({ report }: { report: string }): ReactElement | null {
  const pin = usePinning(report);
  if (!pin) return null;
  const Icon = pin.pinned ? PinOff : Pin;
  return (
    <DropdownMenuItem disabled={pin.busy} onSelect={pin.toggle}>
      <Icon aria-hidden />
      {words(pin.pinned)}
    </DropdownMenuItem>
  );
}

/** Beside a report or dashboard in a list. */
export function PinButton({ report, name }: { report: string; name: string }): ReactElement | null {
  const pin = usePinning(report);
  if (!pin) return null;
  return (
    <Hint content={words(pin.pinned)}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Pin ${name} to sidebar`}
        aria-pressed={pin.pinned}
        disabled={pin.busy}
        className={cn('pointer-coarse:size-11', pin.pinned ? 'text-thread' : 'text-ink-faint')}
        onClick={pin.toggle}
      >
        <Pin aria-hidden className={cn(pin.pinned && 'fill-current')} />
      </Button>
    </Hint>
  );
}
