import { FormField, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, useToast } from '@ew/ui/components';
import { Copy } from 'lucide-react';
import type { ReactElement } from 'react';

/** Something to take elsewhere as it is, such as an address or a key, with a button that copies it. */
export function CopyField({ label, value, hint }: { label: string; value: string; hint?: string }): ReactElement {
  const toast = useToast();
  return (
    <FormField label={label} {...(hint !== undefined ? { hint } : {})}>
      {(p) => (
        <InputGroup>
          <InputGroupInput
            {...p}
            readOnly
            value={value}
            className="font-mono text-[13px]"
            onFocus={(e) => {
              e.target.select();
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={`Copy the ${label.toLowerCase()}`}
              onClick={() => {
                void navigator.clipboard.writeText(value).then(() => {
                  toast({ tone: 'neutral', message: `${label} copied` });
                });
              }}
            >
              <Copy aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      )}
    </FormField>
  );
}
