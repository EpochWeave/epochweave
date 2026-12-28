import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spinner, useToast } from '@ew/ui/components';
import { FileDown } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { describeError } from '../../../shared/api/client';
import { saveFile } from '../../../shared/ui/save-file';
import { useQuietCommand, useWorkspace } from '../../../shared/workspace/workspace';
import { documentsFor } from '../../../shared/metadata/documents';
import type { RecordJson } from '../../../shared/format/values';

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

/** The documents a record can be made into: one button, or a menu when there are several. */
export function DocumentButton({ record, size }: { record: RecordJson; size: 'default' | 'sm' }): ReactElement | null {
  const { meta } = useWorkspace();
  const { make, making } = useMakePdf();
  const documents = documentsFor(meta, record);
  const [first] = documents;
  if (!first) return null;
  const save = (document: string): void => void make('documents.render', { document, id: record.id });
  const icon = making ? <Spinner /> : <FileDown aria-hidden />;
  if (documents.length === 1)
    return (
      <Button
        size={size}
        variant="outline"
        disabled={making}
        onClick={() => {
          save(first.id);
        }}
      >
        {icon}
        {first.props.name} PDF
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size} variant="outline" disabled={making}>
          {icon}
          Documents
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {documents.map((d) => (
          <DropdownMenuItem
            key={d.id}
            onSelect={() => {
              save(d.id);
            }}
          >
            {d.props.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
