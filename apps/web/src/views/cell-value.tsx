import type { ReactElement } from 'react';
import type { FileLinks } from '../domain/files';
import { pictureKind } from '../domain/layout';
import type { FieldInfo, WorkspaceMeta } from '../domain/metadata';
import { Thumbs } from '../pages/record/files';
import { LinkChip, OptionPill } from './option-mark';

/** A field's value in a list: choices as pills, linked records as chips, photos small, the rest as text. */
export function CellValue({
  meta,
  field,
  value,
  text,
  links,
}: {
  meta: WorkspaceMeta;
  field: FieldInfo;
  value: unknown;
  text: string;
  links: Readonly<Record<string, FileLinks>>;
}): ReactElement | string {
  const { type, options, target } = field.props;
  if (text === '') return '';
  const colorOf = (id: unknown): string | undefined => options?.find((o) => o.id === id)?.color;
  if (type === 'select' || type === 'status') return <OptionPill color={colorOf(value)}>{text}</OptionPill>;
  if (type === 'multiSelect' && Array.isArray(value))
    return (
      <span className="flex gap-1 overflow-hidden">
        {value.map(String).map((id) => (
          <OptionPill key={id} color={colorOf(id)}>
            {options?.find((o) => o.id === id)?.label ?? id}
          </OptionPill>
        ))}
      </span>
    );
  if (type === 'relation') return <LinkChip picture={pictureKind(meta, target ?? '')}>{text}</LinkChip>;
  if (type === 'image') return <Thumbs value={value} links={links} />;
  return text;
}
