import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spinner } from '@ew/ui/components';
import { FileDown } from 'lucide-react';
import { type ReactElement } from 'react';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { documentsFor } from '../../../shared/metadata/documents';
import type { RecordJson } from '../../../shared/format/values';
import { useMakePdf } from '../../../shared/workspace/make-pdf';

/** The documents a record can be made into: a button (one, or a menu when there are several), and as items of a menu. */
export function useDocumentActions(record: RecordJson): { readonly button: ReactElement | null; readonly items: ReactElement | null } {
  const { meta } = useWorkspace();
  const { make, making } = useMakePdf();
  const documents = documentsFor(meta, record);
  const [first] = documents;
  if (!first) return { button: null, items: null };
  const save = (document: string): void => void make('documents.render', { document, id: record.id });
  const icon = making ? <Spinner /> : <FileDown aria-hidden />;
  const items = (
    <>
      {documents.map((d) => (
        <DropdownMenuItem
          key={d.id}
          disabled={making}
          onSelect={() => {
            save(d.id);
          }}
        >
          {icon}
          {d.props.name} PDF
        </DropdownMenuItem>
      ))}
    </>
  );
  if (documents.length === 1)
    return {
      items,
      button: (
        <Button
          size="lg"
          variant="outline"
          disabled={making}
          onClick={() => {
            save(first.id);
          }}
        >
          {icon}
          {first.props.name} PDF
        </Button>
      ),
    };
  return {
    items,
    button: (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="lg" variant="outline" disabled={making}>
            {icon}
            Documents
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{items}</DropdownMenuContent>
      </DropdownMenu>
    ),
  };
}
