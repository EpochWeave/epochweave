import { useToast } from '@ew/ui/components';
import { useState } from 'react';
import { describeError } from '../api/client';
import { saveFile } from '../ui/save-file';
import { useQuietCommand } from './workspace';

/** Make a PDF with a command and give it to the person. */
export function useMakePdf(): { readonly make: (command: string, input: unknown) => Promise<void>; readonly making: boolean } {
  const command = useQuietCommand();
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const make = async (name: string, input: unknown): Promise<void> => {
    setMaking(true);
    try {
      const pdf = await command<{ name: string; type: string; base64: string }>(name, input);
      saveFile(new Blob([Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0))], { type: pdf.type }), pdf.name);
    } catch (e) {
      toast({ tone: 'refused', message: describeError(e) });
    } finally {
      setMaking(false);
    }
  };
  return { make, making };
}
