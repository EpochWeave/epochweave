import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spinner } from '@ew/ui/components';
import { FileDown } from 'lucide-react';
import { type ReactElement } from 'react';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { documentsFor } from '../../../shared/metadata/documents';
import type { RecordJson } from '../../../shared/format/values';
import { useMakePdf } from '../../../shared/workspace/make-pdf';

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
