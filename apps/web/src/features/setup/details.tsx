import type { Blueprint, BlueprintObject, BlueprintRequirement } from '@ew/composer/blueprint';
import { cn, Loading, BoxSkeleton, TextSkeleton, times } from '@ew/ui/components';
import { ChartColumn, CircleAlert, CircleCheck, FileText, ListChecks, Package, Workflow, type LucideIcon } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { IconByName } from '../../shared/ui/icons';
import { objectIcon } from '../../shared/ui/own-icon';
import { TableShape } from '../../shared/ui/block-shapes';
import { ErrorNote } from '../../shared/ui/page';
import { useRead } from '../../shared/workspace/workspace';
import { FIELD_TYPE_LABEL, ruleText } from './domain/blueprint-words';
import type { Work, WorkKind } from './domain/draft';
import { fieldRule, filledText, limitText, spoken, workText } from './domain/work-words';
import { TRIGGER_LABEL } from '../workflows';

/** What `modules.contents` says a module adds. */
interface Contents {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly summary?: string;
  readonly publisher: string;
  readonly requires: Readonly<Record<string, string>>;
  readonly objects: readonly {
    key: string;
    label: string;
    plural: string;
    description?: string;
    fields: readonly { key: string; label: string; type: string; required?: boolean }[];
    states?: readonly string[];
  }[];
  readonly reports: readonly { id: string; name: string; description?: string; dashboard?: boolean }[];
  readonly workflows: readonly { id: string; name: string; trigger: string; enabled: boolean }[];
  readonly screens: readonly { id: string; name: string }[];
}

const TYPE_WORDS: Readonly<Record<string, string>> = {
  ...FIELD_TYPE_LABEL,
  status: 'Stage',
  file: 'File',
  formula: 'Calculated',
  user: 'Person',
};

function Panel({
  label,
  icon,
  title,
  tag,
  lead,
  tabs,
  children,
}: {
  label: string;
  icon: ReactNode;
  title: string;
  tag?: ReactNode;
  lead?: string;
  tabs?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <section aria-label={label} className="flex min-h-0 min-w-0 flex-[999_1_30rem] flex-col rounded-2xl bg-paper shadow-sheet">
      <header className="flex flex-col gap-1.5 px-5 pt-4 md:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <span aria-hidden className="grid size-[34px] place-items-center rounded-[10px] bg-ground text-ink-muted">
            {icon}
          </span>
          <h2 className="flex-1 text-[22px] font-semibold tracking-tight text-ink">{title}</h2>
          {tag}
        </div>
        {lead !== undefined && lead !== '' ? <p className="text-[13.5px] leading-relaxed text-ink-muted">{lead}</p> : null}
        {tabs}
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-5 pt-4 md:px-6">{children}</div>
    </section>
  );
}

function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (t: T) => void;
  tabs: readonly { id: T; label: string; count?: number }[];
}): ReactElement {
  return (
    <div role="tablist" className="mt-2 flex gap-1 overflow-x-auto border-b border-rule">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => {
            onChange(t.id);
          }}
          className={cn(
            'h-9 shrink-0 border-b-2 px-2.5 text-sm',
            value === t.id ? 'border-primary-line font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink',
          )}
        >
          {t.label}
          {t.count !== undefined ? <span className="ml-1 font-medium text-ink-muted">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

function FieldTable({ rows }: { rows: readonly { name: string; type: string; rule: string; note?: string }[] }): ReactElement {
  return (
    <div className="overflow-hidden rounded-xl border border-rule">
      <table className="w-full border-collapse text-[13.5px]">
        <thead>
          <tr className="bg-ground/60 text-left text-xs text-ink-muted">
            <th scope="col" className="px-3 py-2 font-medium">
              Field
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Type
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Rule
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-rule">
              <td className="px-3 py-2.5 font-medium text-ink">{r.name}</td>
              <td className="px-3 py-2.5 text-ink-muted">{r.type}</td>
              <td className="px-3 py-2.5 text-ink-muted">{r.rule}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A blueprint record in full: its fields, its stages and its rules, and what it reuses. */
export function ObjectDetail({ object, uses }: { object: BlueprintObject; uses?: { label: string; from: string } }): ReactElement {
  const [tab, setTab] = useState<'fields' | 'stages' | 'rules'>('fields');
  const flow = object.statusFlow;
  const rules = object.rules ?? [];
  const tabs = [
    { id: 'fields' as const, label: 'Fields', count: object.fields.length },
    ...(flow ? [{ id: 'stages' as const, label: 'Stages', count: flow.states.length }] : []),
    { id: 'rules' as const, label: 'Rules', count: rules.length + (object.limited ? 1 : 0) },
  ];
  return (
    <Panel
      label={object.name}
      icon={<IconByName name={objectIcon({ icon: object.icon, labelSingular: object.name })} className="size-[18px]" strokeWidth={1.8} />}
      title={object.name}
      tag={
        <span className="rounded-md border border-rule px-2 py-0.5 text-xs text-ink-muted">
          {uses ? `Adds to ${uses.label}, ${uses.from}` : 'New record'}
        </span>
      }
      {...(object.description !== undefined ? { lead: object.description } : {})}
      tabs={<Tabs value={tab} onChange={setTab} tabs={tabs} />}
    >
      {tab === 'fields' ? (
        <FieldTable
          rows={object.fields.map((f) => ({
            name: f.name,
            type:
              f.type === 'relation'
                ? `Link to ${f.linksTo ?? 'a record'}`
                : f.type === 'select' || f.type === 'multiSelect'
                  ? `${FIELD_TYPE_LABEL[f.type]}: ${(f.options ?? []).join(', ')}`
                  : f.type === 'money' && f.currency !== undefined
                    ? `Money, ${f.currency}`
                    : FIELD_TYPE_LABEL[f.type],
            rule: filledText(f) ?? fieldRule(f),
          }))}
        />
      ) : null}
      {tab === 'stages' && flow ? (
        <div className="flex flex-col gap-4">
          <ol className="flex flex-wrap items-center gap-2">
            {flow.states.map((s, i) => (
              <li key={s.name} className="flex items-center gap-2">
                <span
                  className={cn(
                    'rounded-full border px-3 py-1 text-sm',
                    s.name === flow.start ? 'border-primary-line font-semibold' : 'border-rule',
                    s.final === true && 'bg-ground',
                  )}
                >
                  {s.name}
                  {s.locked === true ? <span className="font-normal text-ink-muted">, locked</span> : null}
                </span>
                {i < flow.states.length - 1 ? (
                  <span aria-hidden className="text-ink-faint">
                    →
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          <p className="text-[13px] text-ink-muted">New records start in {flow.start}.</p>
          <ul className="flex flex-col gap-1.5 text-sm">
            {flow.moves.map((m) => (
              <li key={`${m.name}${m.from}`} className="text-ink">
                <b className="font-medium">{m.name}</b>
                <span className="text-ink-muted">
                  : {m.from} to {m.to}
                  {m.roles && m.roles.length > 0 ? `, only by ${m.roles.join(' or ')}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {tab === 'rules' ? (
        rules.length === 0 && !object.limited ? (
          <p className="text-sm text-ink-muted">
            No rules. Ask the assistant to add one, like “invoices need a customer before they are sent”.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {object.limited ? (
              <li className="rounded-xl border border-rule px-4 py-3">
                <b className="block font-semibold text-ink">Never more than there is</b>
                <span className="block text-[13px] text-ink-muted">{limitText(object.limited)}</span>
              </li>
            ) : null}
            {rules.map((r) => (
              <li key={r.name} className="rounded-xl border border-rule px-4 py-3">
                <b className="block font-semibold text-ink">{r.name}</b>
                <span className="block text-[13px] text-ink-muted">{ruleText(r)}</span>
                <span className="mt-1 block text-[13px] text-ink">People are told: “{r.message}”</span>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Panel>
  );
}

const WORK: Readonly<Record<WorkKind, { icon: LucideIcon; tag: string; lead?: string }>> = {
  document: { icon: FileText, tag: 'New document' },
  report: { icon: ChartColumn, tag: 'New report' },
  workflow: { icon: Workflow, tag: 'New workflow', lead: 'It runs by itself once it is added. You can change or stop it in Workflows.' },
};

/** A line in which {Customer.Phone} stands out as a value of the record, in words. */
function WithValues({ children }: { children: string }): ReactElement {
  return (
    <>
      {children.split(/(\{[^{}]+\})/).map((part, i) =>
        part.startsWith('{') && part.endsWith('}') ? (
          <span key={i} className="rounded-[5px] bg-ground px-1.5 py-px text-ink">
            {spoken(part.slice(1, -1))}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** A document, report or workflow of the draft in full, in plain words. */
export function WorkDetail({ blueprint, work }: { blueprint: Blueprint; work: Work }): ReactElement {
  const { icon: Icon, tag, lead } = WORK[work.kind];
  return (
    <Panel
      label={work.name}
      icon={<Icon className="size-[18px]" strokeWidth={1.8} />}
      title={work.name}
      tag={<span className="rounded-md border border-rule px-2 py-0.5 text-xs text-ink-muted">{tag}</span>}
      {...(lead !== undefined ? { lead } : {})}
    >
      <ol className="flex flex-col divide-y divide-rule border-y border-rule">
        {workText(blueprint, work).map(({ label, lines }, i) => (
          <li key={i} className="flex flex-col gap-1 py-3 text-sm">
            <b className="font-medium text-ink">{label}</b>
            {lines.map((line, n) => (
              <p key={n} className="leading-relaxed text-ink-muted">
                <WithValues>{line}</WithValues>
              </p>
            ))}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** Each thing people asked for, with what of the draft does it, and the examples it was tried on. */
export function AskedDetail({
  requirements,
  examples,
  onShow,
}: {
  requirements: readonly BlueprintRequirement[];
  examples: readonly { name: string; ok: boolean }[];
  /** Shows a part of the draft by its name; nothing for a name that has no page of its own. */
  onShow: (name: string) => (() => void) | undefined;
}): ReactElement {
  const missing = requirements.filter((r) => r.missing !== undefined);
  const done = requirements.filter((r) => r.missing === undefined);
  return (
    <Panel
      label="What you asked for"
      icon={<ListChecks className="size-[18px]" strokeWidth={1.8} />}
      title="What you asked for"
      lead="Read this before you apply. If something is missing or means something else, tell the assistant."
    >
      <div className="flex flex-col gap-6">
        {missing.length > 0 ? (
          <Asked title="Not included, or not wholly">
            {missing.map((r) => (
              <Need key={r.need} need={r.need} tone="attention">
                {r.missing}
              </Need>
            ))}
          </Asked>
        ) : null}
        {done.length > 0 ? (
          <Asked title="Included">
            {done.map((r) => (
              <Need key={r.need} need={r.need}>
                <DoneBy names={r.by} onShow={onShow} />
              </Need>
            ))}
          </Asked>
        ) : null}
        {examples.length > 0 ? (
          <Asked title="Tried on examples">
            {examples.map((x) => (
              <Need key={x.name} need={x.name} tone={x.ok ? 'settled' : 'attention'}>
                {x.ok ? undefined : 'Did not go as expected'}
              </Need>
            ))}
          </Asked>
        ) : null}
      </div>
    </Panel>
  );
}

function Asked({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold text-ink-muted">{title}</h3>
      <ul className="flex flex-col divide-y divide-rule border-y border-rule">{children}</ul>
    </section>
  );
}

function Need({ need, tone = 'settled', children }: { need: string; tone?: 'settled' | 'attention'; children?: ReactNode }): ReactElement {
  const Icon = tone === 'settled' ? CircleCheck : CircleAlert;
  return (
    <li className="flex gap-3 py-3 text-sm">
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone === 'settled' ? 'text-settled' : 'text-attention')} />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium text-ink">{need}</span>
        {children !== undefined ? <div className="leading-relaxed text-ink-muted">{children}</div> : null}
      </div>
    </li>
  );
}

function DoneBy({ names, onShow }: { names: readonly string[]; onShow: (name: string) => (() => void) | undefined }): ReactElement {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {names.map((name) => {
        const show = onShow(name);
        return show ? (
          <button
            key={name}
            type="button"
            onClick={show}
            className="text-left text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink"
          >
            {spokenPart(name)}
          </button>
        ) : (
          <span key={name}>{spokenPart(name)}</span>
        );
      })}
    </span>
  );
}

/** "Hire line.limited" and "Hire.Late charge" as people say them. */
const spokenPart = (name: string): string =>
  name.endsWith('.limited') ? `Never more than there is, ${name.slice(0, -'.limited'.length).toLowerCase()}` : spoken(name);

/** A module or record in full, on its way: its mark and name, what it is, its tabs and a table. */
export function DetailLoading(): ReactElement {
  return (
    <Loading
      label="Loading the module"
      className="flex min-h-0 min-w-0 flex-[999_1_30rem] flex-col gap-4 rounded-2xl bg-paper px-5 pb-5 pt-4 shadow-sheet md:px-6"
    >
      <div className="flex items-center gap-2.5 text-[22px]">
        <BoxSkeleton className="size-[34px] rounded-[10px]" />
        <TextSkeleton className="w-44" />
      </div>
      <TextSkeleton className="w-4/5" />
      <div className="flex gap-6 border-b border-rule pb-3 text-sm">
        {times(3).map((n) => (
          <TextSkeleton key={n} className="w-20" />
        ))}
      </div>
      <TableShape rows={6} columns={3} />
    </Loading>
  );
}

/** A catalog module in full: the records, reports, workflows and screens it adds. */
export function ModuleDetail({ moduleKey }: { moduleKey: string }): ReactElement {
  const contents = useRead<Contents>('modules.contents', { key: moduleKey });
  const [tab, setTab] = useState<'records' | 'reports' | 'workflows'>('records');
  const [open, setOpen] = useState<string>();
  if (contents.isLoading) return <DetailLoading />;
  if (contents.error || !contents.data)
    return (
      <section className="flex min-w-0 flex-[999_1_30rem] flex-col rounded-2xl bg-paper p-5 shadow-sheet">
        <ErrorNote error={contents.error ?? new Error('This module could not be read.')} />
      </section>
    );
  const c = contents.data;
  const shownObject = c.objects.find((o) => o.key === open) ?? c.objects[0];
  return (
    <Panel
      label={c.name}
      icon={<Package className="size-[18px]" strokeWidth={1.8} />}
      title={c.name}
      tag={<span className="text-xs text-ink-muted">{`Version ${c.version}, by ${c.publisher}`}</span>}
      lead={c.description}
      tabs={
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'records', label: 'Records', count: c.objects.length },
            { id: 'reports', label: 'Reports', count: c.reports.length },
            { id: 'workflows', label: 'Workflows', count: c.workflows.length },
          ]}
        />
      }
    >
      {tab === 'records' ? (
        c.objects.length === 0 ? (
          <p className="text-sm text-ink-muted">This module adds no records of its own.</p>
        ) : (
          <div className="flex flex-wrap gap-5">
            <ul className="flex min-w-48 flex-[1_1_12rem] flex-col gap-0.5">
              {c.objects.map((o) => (
                <li key={o.key}>
                  <button
                    type="button"
                    aria-current={shownObject?.key === o.key ? 'true' : undefined}
                    onClick={() => {
                      setOpen(o.key);
                    }}
                    className={cn(
                      'w-full rounded-lg px-2.5 py-2 text-left text-sm',
                      shownObject?.key === o.key ? 'bg-ground font-semibold text-ink' : 'text-ink hover:bg-ground/60',
                    )}
                  >
                    {o.plural}
                    <span className="block text-xs font-normal text-ink-muted">{o.fields.length} fields</span>
                  </button>
                </li>
              ))}
            </ul>
            {shownObject ? (
              <div className="flex min-w-0 flex-[3_1_22rem] flex-col gap-3">
                {shownObject.description !== undefined ? <p className="text-[13.5px] text-ink-muted">{shownObject.description}</p> : null}
                <FieldTable
                  rows={shownObject.fields.map((f) => ({
                    name: f.label,
                    type: TYPE_WORDS[f.type] ?? f.type,
                    rule: f.required === true ? 'Required' : '',
                  }))}
                />
                {shownObject.states !== undefined && shownObject.states.length > 0 ? (
                  <p className="text-[13px] text-ink-muted">Stages: {shownObject.states.join(', ')}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      ) : null}
      {tab === 'reports' ? (
        <ul className="flex flex-col gap-2">
          {c.reports.length === 0 ? <li className="text-sm text-ink-muted">No reports.</li> : null}
          {c.reports.map((r) => (
            <li key={r.id} className="rounded-xl border border-rule px-4 py-3">
              <b className="block font-semibold text-ink">{r.name}</b>
              <span className="block text-[13px] text-ink-muted">{r.dashboard === true ? 'Dashboard' : (r.description ?? 'Report')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {tab === 'workflows' ? (
        <ul className="flex flex-col gap-2">
          {c.workflows.length === 0 ? <li className="text-sm text-ink-muted">No workflows.</li> : null}
          {c.workflows.map((w) => (
            <li key={w.id} className="rounded-xl border border-rule px-4 py-3">
              <b className="block font-semibold text-ink">{w.name}</b>
              <span className="block text-[13px] text-ink-muted">
                {TRIGGER_LABEL[w.trigger as keyof typeof TRIGGER_LABEL] ?? 'Runs on its own'}
                {w.enabled ? '' : ', off until you turn it on'}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
