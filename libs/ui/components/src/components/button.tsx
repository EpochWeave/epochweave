import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../domain/cn';

const button = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium transition-colors duration-[120ms] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        /** The one action that moves the work forward. */
        primary: 'bg-thread text-thread-ink hover:bg-thread/90',
        secondary: 'border border-rule-strong bg-surface text-ink hover:bg-sunken',
        quiet: 'text-ink-muted hover:bg-sunken hover:text-ink',
        danger: 'border border-refused/40 bg-surface text-refused hover:bg-refused-soft',
      },
      size: { sm: 'h-7 px-2.5 text-sm', md: 'h-8 px-3 text-base', icon: 'size-8' },
    },
    defaultVariants: { tone: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  /** Render the child element (e.g. a link) with button styles. */
  readonly asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, tone, size, asChild = false, type, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp ref={ref} className={cn(button({ tone, size }), className)} {...(asChild ? {} : { type: type ?? 'button' })} {...props} />;
});
Button.displayName = 'Button';
