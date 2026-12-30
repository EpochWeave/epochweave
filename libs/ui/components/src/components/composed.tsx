/**
 * Small compositions of the shadcn/ui parts that the app uses everywhere, so screens stay alike:
 * a labelled field, a select from a list of options, a dialog with title and actions, a menu of
 * actions, a hint, status badges, empty states and notifications.
 */
import { useId, type ReactElement, type ReactNode } from 'react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Badge } from '../shadcn/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../shadcn/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../shadcn/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '../shadcn/empty';
import { Field, FieldDescription, FieldError, FieldLabel } from '../shadcn/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../shadcn/select';
import { Toaster } from '../shadcn/sonner';
import { TextSkeleton } from './loading';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../shadcn/tooltip';

export interface ControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  required?: boolean;
}

export interface FormFieldProps {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly required?: boolean;
  readonly className?: string;
  /** stacked: label above the control. inline: label beside it, as in a record's properties. */
  readonly layout?: 'stacked' | 'inline';
  /** Renders the control; spread the given props onto it so label, hint and error are linked. */
  readonly children: (control: ControlProps) => ReactElement;
}

/** A labelled control with an optional hint and an error that screen readers announce. */
export function FormField({ label, hint, error, required, className, layout = 'stacked', children }: FormFieldProps): ReactElement {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint !== undefined ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ');
  return (
    <Field
      data-invalid={error ? true : undefined}
      className={cn(
        'gap-1.5',
        layout === 'inline' && 'grid grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)] items-center gap-x-4 gap-y-1',
        className,
      )}
    >
      <FieldLabel htmlFor={id} className={layout === 'inline' ? 'font-normal text-muted-foreground' : undefined}>
        {label}
        {required ? (
          <>
            <span aria-hidden className="text-thread">
              *
            </span>
            <span className="sr-only">(required)</span>
          </>
        ) : null}
      </FieldLabel>
      {children({
        id,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        ...(error ? { 'aria-invalid': true } : {}),
        ...(required ? { required: true } : {}),
      })}
      {hint !== undefined ? (
        <FieldDescription id={hintId} className={layout === 'inline' ? 'col-start-2' : undefined}>
          {hint}
        </FieldDescription>
      ) : null}
      {error ? (
        <FieldError id={errorId} role="alert" className={layout === 'inline' ? 'col-start-2' : undefined}>
          {error}
        </FieldError>
      ) : null}
    </Field>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface OptionSelectProps {
  readonly value: string | undefined;
  readonly onValueChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  /** Its choices are on their way: it cannot be opened yet, and shows no choice. */
  readonly loading?: boolean;
  readonly id?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly size?: 'sm' | 'default';
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
}

/** Pick one option from a list. */
export function OptionSelect({
  value,
  onValueChange,
  options,
  placeholder,
  loading = false,
  id,
  disabled,
  className,
  size = 'default',
  ...aria
}: OptionSelectProps): ReactElement {
  return (
    <Select {...(value !== undefined ? { value } : {})} onValueChange={onValueChange} disabled={loading || disabled === true}>
      <SelectTrigger {...(id !== undefined ? { id } : {})} {...aria} size={size} className={cn('w-full', className)}>
        {loading ? <TextSkeleton className="w-24" /> : <SelectValue {...(placeholder !== undefined ? { placeholder } : {})} />}
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export interface SimpleDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children?: ReactNode;
  /** Buttons at the bottom; the main action last. */
  readonly actions?: ReactNode;
  readonly wide?: boolean;
}

/** A focused task over the page: focus is trapped inside and returns where it came from. */
export function SimpleDialog({ open, onOpenChange, title, description, children, actions, wide }: SimpleDialogProps): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <DialogHeader className="px-5 pt-5 pb-2">
          <DialogTitle>{title}</DialogTitle>
          {description !== undefined ? (
            <DialogDescription>{description}</DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{title}</DialogDescription>
          )}
        </DialogHeader>
        <div className="overflow-y-auto px-5 pt-2 pb-5">{children}</div>
        {actions !== undefined ? <DialogFooter className="m-0 px-5 py-3">{actions}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}

export interface ActionItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  /** Draw a separator above this item. */
  readonly separated?: boolean;
}

/** Actions as the items of a menu. */
export function ActionItems({ items }: { items: readonly ActionItem[] }): ReactElement {
  return (
    <>
      {items.map((it) => (
        <div key={it.label}>
          {it.separated === true ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem
            onSelect={it.onSelect}
            {...(it.disabled !== undefined ? { disabled: it.disabled } : {})}
            variant={it.danger === true ? 'destructive' : 'default'}
          >
            {it.label}
          </DropdownMenuItem>
        </div>
      ))}
    </>
  );
}

/** A small list of actions behind a button. */
export function ActionMenu({
  trigger,
  items,
  label,
  align = 'end',
}: {
  trigger: ReactElement;
  items: readonly ActionItem[];
  label: string;
  align?: 'start' | 'end';
}): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild aria-label={label}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-44">
        <ActionItems items={items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A short explanation on hover and keyboard focus. */
export function Hint({
  content,
  children,
  side,
}: {
  content: ReactNode;
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent {...(side !== undefined ? { side } : {})}>{content}</TooltipContent>
    </Tooltip>
  );
}

const TONES = {
  neutral: 'border-transparent bg-muted text-muted-foreground',
  thread: 'border-transparent bg-thread-soft text-thread',
  settled: 'border-transparent bg-settled-soft text-settled',
  attention: 'border-transparent bg-attention-soft text-attention',
  refused: 'border-transparent bg-refused-soft text-refused',
} as const;

/** A badge whose colour says what kind of outcome it is. */
export function StatusBadge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
  className?: string;
}): ReactElement {
  return <Badge className={cn('rounded-sm font-medium', TONES[tone], className)}>{children}</Badge>;
}

/** An empty screen says what belongs here and offers the action that fills it. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): ReactElement {
  return (
    <Empty className="border border-dashed py-10">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children !== undefined ? <EmptyDescription>{children}</EmptyDescription> : null}
      </EmptyHeader>
      {action !== undefined ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

export interface Notice {
  readonly tone: 'settled' | 'refused' | 'neutral';
  readonly message: string;
  /** One button on the notice, such as Undo. */
  readonly action?: { readonly label: string; readonly onClick: () => void };
}

/** Say what just happened ("Saved", "Moved to Approved") without taking focus. */
export function useToast(): (n: Notice) => void {
  return notify;
}

export function notify(n: Notice): void {
  const options = n.action !== undefined ? { action: { label: n.action.label, onClick: n.action.onClick } } : {};
  if (n.tone === 'settled') toast.success(n.message, options);
  else if (n.tone === 'refused') toast.error(n.message, options);
  else toast(n.message, options);
}

/** Wrap the app once: tooltips and the notification area. */
export function UiProvider({ children }: { children: ReactNode }): ReactElement {
  return (
    <TooltipProvider delayDuration={300}>
      {children}
      {/* The bottom holds the buttons of drawers and sheets. */}
      <Toaster position="top-center" closeButton />
    </TooltipProvider>
  );
}
