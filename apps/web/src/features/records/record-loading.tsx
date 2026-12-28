import { BoxSkeleton, Loading, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { BLOCK_LABEL, childrenOf, layoutFor, pictureKind, sectionFields, shows } from '../../shared/metadata/layout';
import { stagesOf, type FieldInfo, type WorkspaceMeta } from '../../shared/metadata/metadata';
import { usePhone } from '../../shared/ui/phone';
import { useWorkspace } from '../../shared/workspace/workspace';
import { ValueLoading } from './fields/value-loading';
import { blockColumns } from './page/block-columns';
import { BlockFrame } from './page/block-frame';
import { MessagesLoading, TableLoading, TimelineLoading, RunsLoading } from './page/block-loading';
import { TabBlocks } from './page/tab-blocks';

/**
 * A record on its way, drawn from its object's own layout: its real sections, field names, stages, tabs
 * and blocks, with only the values missing. What depends on its stage is drawn as for a new record.
 */
export function RecordLoading({ object, variant = 'page' }: { object: string; variant?: 'page' | 'drawer' }): ReactElement {
  const { meta } = useWorkspace();
  const o = meta.object(object);
  const page = variant === 'page';
  const { elements } = layoutFor(meta, object);
  const picture = pictureKind(meta, object);
  const avatar =
    picture !== undefined ? (
      <BoxSkeleton className={cn(page ? 'size-10' : 'size-6', picture === 'company' ? 'rounded-md' : 'rounded-full')} />
    ) : null;
  const actions = <BoxSkeleton className="h-8 w-56 max-w-full rounded-lg opacity-60 pointer-coarse:h-11" />;
  const label = `Opening the ${o?.props.labelSingular.toLowerCase() ?? 'record'}`;
  if (!page)
    return (
      <Loading label={label} className="flex h-full min-h-0 flex-1 flex-col">
        <div className="flex h-[61px] shrink-0 items-center border-b border-hairline px-5 text-xs text-ink-muted">
          {o?.props.labelSingular} preview
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-hidden px-6 py-5">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2.5 text-lg">
              {avatar}
              <TextSkeleton className="w-44" />
            </div>
            {actions}
          </div>
          <Sections object={object} elements={elements} drawer />
        </div>
      </Loading>
    );
  return (
    <Loading label={label} className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
        <div className="flex min-h-[26px] items-center gap-1.5 text-xs text-ink-muted">
          {o?.props.labelPlural}
          <span>/</span>
          <TextSkeleton className="w-24" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3 text-2xl pointer-coarse:min-h-11">
            {avatar}
            <TextSkeleton className="w-56" />
          </div>
          {actions}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-wrap content-start gap-6 px-6 pb-5 pt-4">
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-3.5 sm:max-w-[320px]">
          <Sections object={object} elements={elements} />
        </div>
        <div className="min-w-0 flex-[1_1_480px]">
          <Main object={object} elements={elements} />
        </div>
      </div>
    </Loading>
  );
}

/** The stage a new record is in. */
function firstStage(meta: WorkspaceMeta, object: string): { stage?: string } {
  const flow = meta.flows(object)[0];
  return flow ? { stage: flow.props.initial } : {};
}

/** The field panel: the object's stages, then its sections with their field names. */
function Sections({ object, elements, drawer }: { object: string; elements: readonly LayoutElement[]; drawer?: boolean }): ReactElement {
  const { meta } = useWorkspace();
  const flow = meta.flows(object)[0];
  const calculated = meta.calculatedFields(object);
  let sections = childrenOf(elements, 'section').filter((s) => shows(s, firstStage(meta, object)));
  if (drawer === true) {
    const first = sections.find((s) => s.stage !== true);
    sections = sections.filter((s) => s.stage === true || s === first);
  }
  return (
    <>
      {sections.map((s) => {
        if (s.stage === true)
          return flow ? (
            <div key={s.id} className="flex flex-col gap-0.5">
              <p className="px-2.5 pb-1 font-semibold text-ink">{s.label ?? 'Stage'}</p>
              <div className="flex flex-col px-2.5 pt-1">
                {stagesOf(flow, flow.props.initial).map((state, i, all) => (
                  <div key={state.key} className="grid grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3">
                    <span className="flex flex-col items-center">
                      <BoxSkeleton className="size-[1.125rem] rounded-full" />
                      {i < all.length - 1 ? <span className="w-0.5 flex-1 bg-rule" /> : null}
                    </span>
                    <div className={cn('min-w-0', i < all.length - 1 && 'pb-3')}>
                      <p className="leading-[1.125rem] text-ink-muted">{state.label}</p>
                      {i === 0 ? (
                        <div className="text-xs">
                          <TextSkeleton className="w-28" />
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null;
        const fields = sectionFields(meta, object, elements, s.id);
        if (fields.length === 0) return null;
        return (
          <div
            key={s.id}
            className={cn('flex flex-col gap-0.5', drawer !== true && 'border-t border-hairline pt-3 first:border-t-0 first:pt-0')}
          >
            {drawer === true ? null : <p className="px-2.5 pb-1 font-semibold text-ink">{s.label ?? 'Details'}</p>}
            {fields.map((f, n) => (
              <div
                key={f.id}
                className={cn(
                  'grid grid-cols-[116px_minmax(0,1fr)] items-center px-2.5 py-1.5',
                  // A value that can be changed is as high as a finger needs.
                  calculated.has(f.props.key) || f.props.readOnly === true ? 'min-h-10' : 'min-h-[34px] pointer-coarse:min-h-14',
                )}
              >
                <span className="truncate pr-2 text-ink-muted">{f.props.label}</span>
                <ValueLoading meta={meta} field={f} n={n} />
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

/** The tabs, and the first one's blocks where the layout puts them. */
function Main({ object, elements }: { object: string; elements: readonly LayoutElement[] }): ReactElement | null {
  const { meta } = useWorkspace();
  const at = { ...firstStage(meta, object), phone: usePhone() };
  const tabs = childrenOf(elements, 'tab').filter((t) => shows(t, at));
  const first = tabs[0];
  if (!first) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex gap-0.5 overflow-hidden border-b border-hairline text-sm">
        {tabs.map((t) => (
          <span
            key={t.id}
            className={cn('shrink-0 px-3 py-[9px]', t === first ? 'border-b-2 border-ink font-semibold text-ink' : 'text-ink-muted')}
          >
            {t.label ?? 'Tab'}
          </span>
        ))}
      </div>
      <div className="pt-3.5">
        <TabBlocks
          blocks={childrenOf(elements, 'block', first.id).filter((b) => shows(b, at))}
          draw={(b) => <BlockLoading element={b} object={object} />}
        />
      </div>
    </div>
  );
}

/** One block of the layout on its way. */
function BlockLoading({ element, object }: { element: LayoutElement; object: string }): ReactElement | null {
  const { meta } = useWorkspace();
  const kind = element.block;
  if (kind === undefined) return null;
  const known = blockColumns(meta, object, element);
  if (kind === 'highlights')
    return (
      <BlockFrame {...(element.label !== undefined ? { title: element.label } : {})} bare>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
          {(element.figures ?? []).map((f) => (
            <div key={f.id} className="rounded-[10px] bg-sunken px-3 py-2.5">
              <p className="truncate text-xs text-ink-muted">
                {f.label ??
                  (f.count !== undefined ? meta.object(f.count)?.props.labelPlural : meta.field(object, f.field ?? '')?.props.label)}
              </p>
              <div className="mt-0.5 text-[18px]">
                <TextSkeleton className="w-24" />
              </div>
            </div>
          ))}
        </div>
      </BlockFrame>
    );
  if (kind === 'document') return <DocumentLoading object={object} element={element} columns={known?.columns ?? []} />;
  if ((kind === 'related' || kind === 'lines') && !known) return null;
  return (
    <BlockFrame title={element.label ?? known?.title ?? BLOCK_LABEL[kind]}>
      {kind === 'conversation' ? (
        <MessagesLoading />
      ) : kind === 'timeline' ? (
        <TimelineLoading />
      ) : kind === 'runs' ? (
        <RunsLoading />
      ) : (
        <TableLoading columns={known?.columns ?? []} />
      )}
    </BlockFrame>
  );
}

/** The record as a printed page: its name, who it is for, and its lines. */
function DocumentLoading({
  object,
  element,
  columns,
}: {
  object: string;
  element: LayoutElement;
  columns: readonly FieldInfo[];
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const header = (element.fields ?? []).flatMap((k) => meta.field(object, k) ?? []);
  return (
    <div className="flex w-full max-w-[720px] flex-col gap-5 rounded-md border border-rule bg-surface px-4 py-6 sm:px-9 sm:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <span className="font-semibold text-ink">{settings.name}</span>
        <div className="flex flex-col items-end">
          <p className="text-2xl font-semibold tracking-tight text-ink">{meta.object(object)?.props.labelSingular}</p>
          <TextSkeleton className="w-24" />
        </div>
      </div>
      <div className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
        {header.map((f, n) => (
          <div key={f.id}>
            <p className="text-xs text-ink-muted">{f.props.label}</p>
            <div className="mt-0.5">
              <TextSkeleton className={skeletonWidth(n)} />
            </div>
          </div>
        ))}
      </div>
      {columns.length > 0 ? <TableLoading columns={columns} /> : null}
      <div className="flex flex-col items-end text-sm">
        {times(2).map((n) => (
          <TextSkeleton key={n} className="w-40" />
        ))}
      </div>
    </div>
  );
}
