import { AsyncLocalStorage } from 'node:async_hooks';
import type { CommandContext, RecordRulesPort } from '@ew/platform/commands';
import type { ObjectModel, RecordJson, RecordRepository } from '@ew/platform/data';
import type { WorkspaceView } from '../composition/types';

type ViewOf = (tenantId: string) => Promise<WorkspaceView>;
type Values = Readonly<Record<string, unknown>>;

const views = new AsyncLocalStorage<Map<string, Promise<WorkspaceView>>>();
/** Linked records read ahead for a check of many records; null for one that the person may not read. */
const links = new AsyncLocalStorage<Map<string, RecordJson | null>>();
/** As many records as one list gives. */
const PAGE = 500;
const at = (object: string, id: string): string => `${object}/${id}`;

/**
 * The workspace's setup, asked for once by a command that works on many records. Only for commands that do
 * not change the setup: to them it stays as it was when they began.
 */
export function steadyViews(view: ViewOf): ViewOf {
  return (tenantId) => {
    const kept = views.getStore();
    if (!kept) return view(tenantId);
    const known = kept.get(tenantId) ?? view(tenantId);
    kept.set(tenantId, known);
    return known;
  };
}
export const steadily: NonNullable<RecordRulesPort['steadily']> = (work) => (views.getStore() ? work() : views.run(new Map(), work));

/** A linked record as the person may read it: none when it is gone or not theirs to see. */
export async function readLinked(
  repo: Pick<RecordRepository, 'get'>,
  ctx: CommandContext,
  target: ObjectModel,
  id: string,
): Promise<RecordJson | undefined> {
  const ahead = links.getStore()?.get(at(target.object.key, id));
  if (ahead !== undefined) return ahead ?? undefined;
  const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, target, id);
  return r && (await ctx.access.canRecord(target.object.key, r, 'read')) ? r : undefined;
}

/**
 * Whether saving one record of an object leaves what the rules say of the others as it was. It does not when
 * they read the same object, or one that is worked out from it; an extension may read anything.
 */
export function independentOf({ rules, models, extensions }: WorkspaceView, m: ObjectModel): boolean {
  const of = m.object.key;
  if (extensions.some((x) => x.object === of && (x.point === 'record.prepare' || x.point === 'record.validate'))) return false;
  const touched = new Set([of]);
  for (const object of touched) for (const { target } of rules.summedBy(object, models.get(object)?.fields ?? [])) touched.add(target);
  const targetOf = (object: string, link: string): string | undefined => models.get(object)?.fields.find((f) => f.key === link)?.target;
  const read = [
    ...rules
      .aggregatesFor(of)
      .flatMap(({ spec }) => [
        spec.object,
        ...spec.where.flatMap((w) => (w.field.includes('.') ? targetOf(spec.object, w.field.split('.')[0] ?? '') : undefined)),
      ]),
    ...rules.linkedFields(of).map((k) => targetOf(of, k)),
    ...rules.deepLinks(of).map(({ link, sub }) => targetOf(targetOf(of, link) ?? '', sub)),
    ...rules.parentLocks(m.fields).flatMap((p) => (p.target === of ? [of] : [])),
    ...m.fields.map((f) => targetOf(of, f.fillFrom?.split('.')[0] ?? '')),
  ];
  return !read.some((object) => object !== undefined && touched.has(object));
}

/**
 * Check many records with the records they link to read ahead, in one query for each kind of link. Not for
 * the save itself: by then what was read may have changed.
 */
export function checkingMany(repo: Pick<RecordRepository, 'list'>, view: ViewOf): NonNullable<RecordRulesPort['checkingMany']> {
  return async <T>(ctx: CommandContext, m: ObjectModel, records: readonly Values[], check: () => Promise<T>): Promise<T> => {
    const { models, rules } = await view(ctx.tenantId);
    const used = new Set([...rules.linkedFields(m.object.key), ...m.fields.flatMap((f) => f.fillFrom?.split('.')[0] ?? [])]);
    const wanted = new Map<string, Set<string>>();
    for (const f of m.fields) {
      if (!used.has(f.key) || f.target === undefined) continue;
      const ids = wanted.get(f.target) ?? new Set<string>();
      for (const r of records) {
        const id = r[f.key];
        if (typeof id === 'string') ids.add(id);
      }
      wanted.set(f.target, ids);
    }
    const ahead = new Map<string, RecordJson | null>();
    for (const [object, ids] of wanted) {
      const target = models.get(object);
      if (!target || ids.size === 0) continue;
      const all = [...ids];
      const found: RecordJson[] = [];
      for (let from = 0; from < all.length; from += PAGE)
        found.push(
          ...(
            await repo.list({ tenantId: ctx.tenantId, actor: ctx.actor }, target, {
              restrict: { ids: all.slice(from, from + PAGE) },
              limit: PAGE,
            })
          ).records,
        );
      const may = await ctx.access.canRecords(object, found, 'read');
      for (const id of ids) ahead.set(at(object, id), null);
      for (const [i, r] of found.entries()) if (may[i] === true) ahead.set(at(object, r.id), r);
    }
    return links.run(ahead, check);
  };
}
