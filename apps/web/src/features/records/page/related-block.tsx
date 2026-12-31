import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { TableLoading } from './block-loading';
import { Button, cn, formatMoney, Loading } from '@ew/ui/components';
import { pictureKind } from '../../../shared/metadata/layout';
import { displayValue, type RecordJson, sumAmounts } from '../../../shared/format/values';
import { Plus } from 'lucide-react';
import { BlockFrame } from './block-frame';
import { LinkChip, OptionPill } from '../../../shared/ui/option-mark';
import { type ReactElement, useState } from 'react';
import { useRelationTitles } from '../views/relation-titles';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { linkOf, relatedColumns, totalColumns } from './block-columns';
import { recordTitle } from '../../../shared/metadata/record-title';
import { useSession } from '../../../shared/workspace/session';
import { CreateSheet } from '../create-sheet';
import type { LayoutElement } from '@ew/shared/contracts';

/** Linked records shown at first. */
const FIRST = 50;

/** Linked records fetched at most; beyond them the list itself is the place to look. */
const MOST = 5000;

/** Every record of the object that links to this one: a total is of all of them, not of a first page. */
function useLinked(object: string, via: FieldInfo | undefined, record: RecordJson) {
  const { id: ws } = useWorkspace();
  const { api } = useSession();
  const input = { object, filter: [{ field: via?.props.key ?? '', op: 'eq', value: record.id }], limit: 500 };
  return useQuery({
    queryKey: [ws, 'records.list', 'linked', input],
    enabled: via !== undefined && object !== '',
    queryFn: async () => {
      const records: RecordJson[] = [];
      let after: string | undefined;
      do {
        const page = await api.command<{ records: RecordJson[]; next?: string }>(ws, 'records.list', {
          ...input,
          ...(after !== undefined ? { after } : {}),
        });
        records.push(...page.records);
        after = page.next;
      } while (after !== undefined && records.length < MOST);
      return { records, more: after !== undefined };
    },
  });
}

/** Records of another object that link to this one, with totals for money columns. */
export function Related({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
  const { id: ws, meta, settings, access } = useWorkspace();
  const other = element.object ?? '';
  const o = meta.object(other);
  const via = linkOf(meta, other, record.object, element.via);
  const columns = relatedColumns(meta, element, via);
  const list = useLinked(o ? other : '', via, record);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const every = list.data?.records ?? [];
  const rows = open ? every : every.slice(0, FIRST);
  const titles = useRelationTitles(
    columns,
    rows.map((r) => r.values),
  );
  if (!o || !via) return null;
  const money = totalColumns(meta, other, columns);
  // In half a page the third of four columns gives way, so that the amount at the end still shows.
  const gives = (i: number): string | false => columns.length > 3 && i === 2 && 'sm:@max-md:hidden';
  const canCreate = element.add !== false && access.canCreate.includes(other);
  return (
    <BlockFrame
      title={element.label ?? o.props.labelPlural}
      action={
        canCreate ? (
          <Button
            variant="ghost"
            size="xs"
            className="text-xs font-semibold text-thread"
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus aria-hidden />
            Add {o.props.labelSingular.toLowerCase()}
          </Button>
        ) : undefined
      }
    >
      {list.isLoading ? (
        <Loading label={`Loading ${o.props.labelPlural.toLowerCase()}`}>
          <TableLoading columns={columns} />
        </Loading>
      ) : rows.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-rule px-3 py-3 text-ink-muted">
          No {o.props.labelPlural.toLowerCase()} yet.
        </p>
      ) : (
        <div className="@container relative overflow-x-auto rounded-[10px] border border-hairline">
          <table className="cards-on-phone w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-head-band text-left text-xs text-ink-muted">
                {columns.map((c, i) => (
                  <th key={c.id} scope="col" className={cn('px-3 py-2 font-medium', c.props.type === 'money' && 'text-right', gives(i))}>
                    {c.props.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-neutral-soft last:border-b-0 hover:bg-sunken">
                  {columns.map((c, i) => (
                    <td
                      key={c.id}
                      data-label={i > 0 ? c.props.label : undefined}
                      className={cn(
                        'px-3 py-2',
                        (i === 0 || c.props.type === 'money') && 'whitespace-nowrap',
                        c.props.type === 'money' && 'ew-figures text-right',
                        gives(i),
                      )}
                    >
                      {i === 0 ? (
                        <Link to={`/w/${ws}/o/${other}/${r.id}`} className="font-medium text-ink hover:underline">
                          {displayValue(c.props, r.values[c.props.key], { timeZone: settings.timeZone, relationTitle: titles }) ||
                            recordTitle(meta, r)}
                        </Link>
                      ) : (
                        <Cell field={c} value={r.values[c.props.key]} titles={titles} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {money.length > 0 && list.data?.more !== true ? (
              <tfoot>
                <tr className="border-t border-hairline bg-head-band font-semibold">
                  {columns.map((c, i) => (
                    <td
                      key={c.id}
                      data-label={money.includes(c) ? c.props.label : undefined}
                      className={cn(
                        'px-3 py-2',
                        (i === 0 || c.props.type === 'money') && 'whitespace-nowrap',
                        c.props.type === 'money' && 'ew-figures text-right',
                        gives(i),
                      )}
                    >
                      {i === 0
                        ? 'Total'
                        : money.includes(c)
                          ? sumAmounts(every.map((r) => r.values[c.props.key]))
                              .map((m) => formatMoney(m))
                              .join(' + ')
                          : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
          {rows.length < every.length ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-full rounded-t-none border-t border-hairline"
              onClick={() => {
                setOpen(true);
              }}
            >
              Show all {every.length.toLocaleString()}
            </Button>
          ) : list.data?.more === true ? (
            <p className="border-t border-hairline px-3 py-2 text-ink-muted">
              The first {every.length.toLocaleString()}.{' '}
              <Link to={`/w/${ws}/o/${other}`} className="font-medium text-ink underline">
                See the rest under {o.props.labelPlural}
              </Link>
            </p>
          ) : null}
        </div>
      )}
      {/* Over the page, so that whoever adds one is still where they were. */}
      {adding ? (
        <CreateSheet
          object={other}
          initial={{ [via.props.key]: record.id }}
          onClose={() => {
            setAdding(false);
          }}
          onCreated={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </BlockFrame>
  );
}

/** A value in a small table: choices as pills, links as chips. */
function Cell({ field, value, titles }: { field: FieldInfo; value: unknown; titles: (id: string) => string | undefined }): ReactElement {
  const { meta, settings } = useWorkspace();
  const text = displayValue(field.props, value, { timeZone: settings.timeZone, relationTitle: titles });
  if (text === '') return <span className="text-ink-faint">—</span>;
  if ((field.props.type === 'select' || field.props.type === 'status') && typeof value === 'string')
    return <OptionPill color={field.props.options?.find((o) => o.id === value)?.color}>{text}</OptionPill>;
  if (field.props.type === 'relation') return <LinkChip picture={pictureKind(meta, field.props.target ?? '')}>{text}</LinkChip>;
  return <span>{text}</span>;
}
