import * as S from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactElement } from 'react';
import { cn } from '../domain/cn';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps {
  readonly value: string | undefined;
  readonly onValueChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly id?: string;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
}

/** A list to pick one option from (keyboard and screen-reader friendly, from Radix). */
export function Select({ value, onValueChange, options, placeholder, id, disabled, ...aria }: SelectProps): ReactElement {
  return (
    <S.Root {...(value !== undefined ? { value } : {})} onValueChange={onValueChange} {...(disabled !== undefined ? { disabled } : {})}>
      <S.Trigger
        {...(id !== undefined ? { id } : {})}
        {...aria}
        className="inline-flex h-8 w-full items-center justify-between gap-2 rounded-control border border-rule-strong bg-surface px-2.5 text-left text-ink data-[placeholder]:text-ink-faint aria-[invalid=true]:border-refused"
      >
        <S.Value {...(placeholder !== undefined ? { placeholder } : {})} />
        <S.Icon>
          <ChevronDown className="size-4 text-ink-muted" aria-hidden />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={4}
          className="z-50 min-w-[var(--radix-select-trigger-width)] rounded-overlay border border-rule bg-surface p-1 shadow-overlay"
        >
          <S.Viewport>
            {options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                className={cn(
                  'relative flex h-8 cursor-default select-none items-center rounded-control pl-7 pr-2 text-ink outline-none data-[highlighted]:bg-thread-soft',
                )}
              >
                <S.ItemIndicator className="absolute left-2">
                  <Check className="size-3.5" aria-hidden />
                </S.ItemIndicator>
                <S.ItemText>{o.label}</S.ItemText>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
