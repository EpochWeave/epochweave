import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
} from '@ew/ui/components';
import type { ReactElement } from 'react';

/** A button for what cannot simply be undone: it says what will happen and asks first. */
export function ConfirmButton({
  label,
  title,
  description,
  tone = 'danger',
  disabled,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  /** Red for what deletes or ends something. */
  tone?: 'danger' | 'plain';
  disabled?: boolean;
  onConfirm: () => void;
}): ReactElement {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={disabled}>
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={tone === 'danger' ? 'destructive' : 'default'} onClick={onConfirm}>
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
