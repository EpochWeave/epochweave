import { ChevronDown } from 'lucide-react';
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { cn } from 'cn';
import { Button } from '../shadcn/button';
import { ButtonGroup, ButtonGroupSeparator } from '../shadcn/button-group';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../shadcn/dropdown-menu';

export interface MainAction {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly onSelect?: () => void;
  /** Where it leads, as an empty link element, instead of something it does. */
  readonly link?: ReactElement<{ children?: ReactNode }>;
  readonly disabled?: boolean;
  /** Why it cannot be done now. */
  readonly title?: string;
}

/**
 * What can be done with a page or a record: the main action in the colour of the controls, buttons for
 * what else is wanted often, and the rest in the menu at the end. Every page's actions are one of these.
 */
export function ActionGroup({
  label,
  main,
  children,
  menu,
  menuLabel = 'More actions',
  size = 'lg',
  className,
}: {
  label: string;
  main?: MainAction | undefined;
  /** Outline buttons between the main action and the menu; a small screen has no room for them. */
  children?: ReactNode;
  /** The items of the menu; without any there is no menu. */
  menu?: ReactNode;
  menuLabel?: string;
  size?: 'lg' | 'default';
  className?: string;
}): ReactElement | null {
  const between = children !== undefined && children !== null && children !== false;
  if (!main && !between && !menu) return null;
  const inside = (
    <>
      {main?.icon}
      <span className="truncate">{main?.label}</span>
    </>
  );
  const attached = main !== undefined && !between;
  const alone = main === undefined && !between;
  return (
    <ButtonGroup aria-label={label} className={cn('max-w-full', className)}>
      {main?.link ? (
        <Button asChild size={size} className="min-w-0 px-3 font-semibold">
          {cloneElement(main.link, undefined, inside)}
        </Button>
      ) : main ? (
        <Button
          size={size}
          className="min-w-0 px-3 font-semibold"
          disabled={main.disabled === true}
          title={main.title}
          onClick={main.onSelect}
        >
          {inside}
        </Button>
      ) : null}
      {children}
      {menu ? (
        <>
          {attached ? <ButtonGroupSeparator className="bg-primary-ink/30" /> : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size={alone ? size : size === 'lg' ? 'icon-lg' : 'icon'}
                variant={attached ? 'default' : 'outline'}
                aria-label={alone ? undefined : menuLabel}
              >
                {alone ? 'Actions' : null}
                <ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : null}
    </ButtonGroup>
  );
}
