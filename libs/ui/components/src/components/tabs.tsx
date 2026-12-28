import type { ComponentProps, ReactElement } from 'react';
import { cn } from 'cn';
import { TabsTrigger as Trigger } from '../shadcn/tabs';

/** A tab whose line, when it is the open one, has the colour of the controls. */
export function TabsTrigger({ className, ...props }: ComponentProps<typeof Trigger>): ReactElement {
  return <Trigger className={cn('after:bg-primary-line', className)} {...props} />;
}
