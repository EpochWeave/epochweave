import {
  fieldText,
  followPath,
  tablesOf,
  type DocumentProps,
  type FieldProps,
  type FieldTextContext,
  type PrintedDocument,
  type PrintedTable,
  type PrintedTableProps,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';
import type { Access } from '@ew/platform/authz';
import { withoutFields } from '@ew/platform/data';
import type { ObjectModel, RecordContext, RecordJson, RecordRepository } from '@ew/platform/data';
import { cleanName } from '@ew/platform/files';
import { DomainError } from '@ew/shared/utils';
import { printed, type PrintedValues } from '../domain/printed';

/** As many as one read returns, and as drawing keeps the server busy for about a quarter of a second. */
const MAX_LINES = 500;
const AMOUNTS: ReadonlySet<string> = new Set(['money', 'decimal', 'integer']);

/** Which records the reader may see. */
export type DocumentAccess = Pick<Access, 'readScope' | 'hiddenFields'>;

export interface DocumentDeps {
  readonly records: Pick<RecordRepository, 'get' | 'list' | 'count' | 'titles'>;
  readonly models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  readonly settings: (tenantId: string) => Promise<WorkspaceSettingsDoc>;
  /** The workspace's people, for fields that name one. */
  readonly people: (tenantId: string) => Promise<readonly { readonly id: string; readonly name: string }[]>;
  /** The logo as it was saved, or null. */
  readonly logo: (tenantId: string) => Promise<string | null>;
  readonly draw: (document: PrintedDocument, logo: string | null) => Promise<Uint8Array>;
}

export interface MadeDocument {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * Makes documents of records (ADR 0047). A document is whole or refused: it never leaves out a line or
 * a linked record or a field its reader may not see without saying so.
 */
export class DocumentService {
  constructor(private readonly deps: DocumentDeps) {}

  async make(ctx: RecordContext, access: DocumentAccess, layout: DocumentProps, recordId: string): Promise<MadeDocument> {
    const [document, logo] = await Promise.all([this.print(ctx, access, layout, recordId), this.deps.logo(ctx.tenantId)]);
    const name = `${layout.name} ${document.number}`.replace(/[/\\]/g, '-');
    return { name: cleanName(`${name}.pdf`, 'pdf'), bytes: await this.deps.draw(document, logo) };
  }

  /** What the document says, before it is drawn. */
  async print(ctx: RecordContext, access: DocumentAccess, layout: DocumentProps, recordId: string): Promise<PrintedDocument> {
    const [models, settings] = await Promise.all([this.deps.models(ctx.tenantId), this.deps.settings(ctx.tenantId)]);
    const seen = new Map(
      await Promise.all([...models].map(async ([key, m]) => [key, withoutFields(m, await access.hiddenFields(key))] as const)),
    );
    const values = await new Reading(this.deps, seen, settings, ctx, access, layout).read(recordId);
    return printed(layout, values, settings);
  }
}

/** Reads what one document prints. */
class Reading {
  private readonly records = new Map<string, Promise<RecordJson | undefined>>();
  private readonly names = new Map<string, string>();
  private peopleRead = false;

  constructor(
    private readonly deps: Pick<DocumentDeps, 'records' | 'people'>,
    private readonly models: ReadonlyMap<string, ObjectModel>,
    private readonly settings: WorkspaceSettingsDoc,
    private readonly ctx: RecordContext,
    private readonly access: DocumentAccess,
    private readonly layout: DocumentProps,
  ) {}

  async read(recordId: string): Promise<PrintedValues> {
    const { layout } = this;
    const record = await this.record(layout.object, recordId);
    if (!record) throw new DomainError('NOT_FOUND', `No ${this.model(layout.object).object.labelSingular.toLowerCase()} ${recordId}`);
    this.checkStage(record);
    const party = await this.party(record);
    const tables = await this.tables(record);
    const paths = [
      ...(layout.fields ?? []).map((f) => f.field),
      ...(layout.totals ?? []).map((f) => f.field),
      ...(layout.notes ?? []).flatMap((n) => (n.field !== undefined ? [n.field] : [])),
    ];
    const texts = new Map<string, string>();
    for (const path of paths) texts.set(path, await this.at(record, path));
    return {
      number: await this.nameOf(record),
      text: (path) => texts.get(path) ?? '',
      label: (path) => this.follow(path, layout.object).field.label,
      party,
      tables,
    };
  }

  private model(object: string): ObjectModel {
    const m = this.models.get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return m;
  }

  private follow(path: string, object: string): { links: readonly FieldProps[]; field: FieldProps } {
    const found = followPath(path, object, (o) => this.models.get(o)?.fields ?? []);
    if (!found && this.usesHidden(path, object))
      throw new DomainError('FORBIDDEN', `The document "${this.layout.name}" prints a field that your role does not see`);
    if (!found)
      throw new DomainError('VALIDATION_FAILED', `The document "${this.layout.name}" prints "${path}", which is not there any more`);
    return found;
  }

  private usesHidden(path: string, object: string): boolean {
    const whole = followPath(path, object, (o) => {
      const m = this.models.get(o);
      return m?.withheld?.all ?? m?.fields ?? [];
    });
    return whole !== undefined;
  }

  /** A record the reader may see; undefined when it was deleted, refused when it is not theirs to see. */
  private record(object: string, id: string): Promise<RecordJson | undefined> {
    const key = `${object}:${id}`;
    const known = this.records.get(key) ?? this.load(object, id);
    this.records.set(key, known);
    return known;
  }

  private async load(object: string, id: string): Promise<RecordJson | undefined> {
    const m = this.model(object);
    const record = await this.deps.records.get(this.ctx, m, id);
    if (!record) return undefined;
    const names = await this.deps.records.titles(this.ctx, m, [id], await this.scope(object));
    if (names[id] === undefined) throw this.refused(m);
    return record;
  }

  private refused(m: ObjectModel): DomainError {
    return new DomainError('FORBIDDEN', `This document names a ${m.object.labelSingular.toLowerCase()} you may not read`);
  }

  private async scope(object: string): Promise<{ ownedBy?: string; ids: readonly string[] } | undefined> {
    const s = await this.access.readScope(object);
    return s.all ? undefined : { ...(s.ownedBy !== undefined ? { ownedBy: s.ownedBy } : {}), ids: s.ids };
  }

  private checkStage(record: RecordJson): void {
    const { stages, name } = this.layout;
    if (!stages) return;
    const flows = this.model(record.object).fields.filter((f) => f.type === 'status');
    if (flows.some((f) => stages.some((s) => s === record.values[f.key]))) return;
    const label = (key: string): string => flows.flatMap((f) => f.options ?? []).find((o) => o.id === key)?.label ?? key;
    throw new DomainError('VALIDATION_FAILED', `"${name}" can be made once the record is ${stages.map(label).join(' or ')}`);
  }

  /** A field of a record, or of one it links to, as people read it. */
  private async at(record: RecordJson, path: string): Promise<string> {
    const { links, field } = this.follow(path, record.object);
    const holder = await this.reach(record, links);
    if (!holder) return '';
    const value = holder.values[field.key];
    await this.readNames([field], [holder.values]);
    return this.text(field, value);
  }

  private async reach(record: RecordJson, links: readonly FieldProps[]): Promise<RecordJson | undefined> {
    let at: RecordJson | undefined = record;
    for (const link of links) {
      const id: unknown = at.values[link.key];
      at = typeof id === 'string' && link.target !== undefined ? await this.record(link.target, id) : undefined;
      if (!at) return undefined;
    }
    return at;
  }

  private text(field: FieldProps, value: unknown): string {
    const context: FieldTextContext = {
      formats: this.settings.locale,
      timeZone: this.settings.locale.timeZone,
      relationTitle: (id) => this.names.get(id) ?? '',
    };
    return fieldText(field, value, context);
  }

  /** The names of the records these fields link to, in one query for each object. */
  private async readNames(fields: readonly FieldProps[], rows: readonly Readonly<Record<string, unknown>>[]): Promise<void> {
    if (fields.some((f) => f.type === 'person') && !this.peopleRead) {
      this.peopleRead = true;
      for (const p of await this.deps.people(this.ctx.tenantId)) this.names.set(p.id, p.name);
    }
    for (const f of fields) {
      if (f.type !== 'relation' || f.target === undefined) continue;
      const ids = [...new Set(rows.map((r) => r[f.key]).filter((id): id is string => typeof id === 'string' && !this.names.has(id)))];
      if (ids.length === 0) continue;
      const m = this.model(f.target);
      const scope = await this.scope(f.target);
      const all = await this.deps.records.titles(this.ctx, m, ids);
      const seen = scope === undefined ? all : await this.deps.records.titles(this.ctx, m, ids, scope);
      if (Object.keys(all).some((id) => seen[id] === undefined)) throw this.refused(m);
      for (const [id, title] of Object.entries(all)) this.names.set(id, title);
    }
  }

  private async nameOf(record: RecordJson): Promise<string> {
    const m = this.model(record.object);
    return (await this.deps.records.titles(this.ctx, m, [record.id]))[record.id] ?? '';
  }

  private async party(record: RecordJson): Promise<PrintedValues['party']> {
    const { party } = this.layout;
    if (!party) return undefined;
    const { links, field } = this.follow(party.field, record.object);
    const who = await this.reach(record, [...links, field]);
    if (!who) return undefined;
    const lines: string[] = [];
    for (const key of party.fields ?? []) lines.push(await this.at(who, key));
    return { label: party.label ?? field.label, name: await this.nameOf(who), lines: lines.filter((l) => l !== '') };
  }

  /** The tables in their order. With several, each says what it lists, and one without rows is left out. */
  private async tables(record: RecordJson): Promise<PrintedTable[]> {
    const [first, ...more] = tablesOf(this.layout);
    if (!first) return [];
    if (more.length === 0) return [await this.table(record, first)];
    const out: PrintedTable[] = [];
    for (const lines of [first, ...more]) {
      const table = await this.table(record, lines);
      if (table.rows.length > 0) out.push({ heading: lines.heading ?? this.model(lines.object).object.labelPlural, ...table });
    }
    return out;
  }

  private async table(record: RecordJson, lines: PrintedTableProps): Promise<PrintedTable> {
    const m = this.model(lines.object);
    const plural = m.object.labelPlural.toLowerCase();
    const filter = [{ field: lines.via, op: 'eq' as const, value: record.id }];
    const { total } = await this.deps.records.count(this.ctx, m, { filter });
    if (total > MAX_LINES)
      throw new DomainError('VALIDATION_FAILED', `A document takes at most ${String(MAX_LINES)} ${plural}; this one has ${String(total)}`);
    const restrict = await this.scope(lines.object);
    if (restrict !== undefined && (await this.deps.records.count(this.ctx, m, { filter, restrict })).total !== total)
      throw new DomainError('FORBIDDEN', `This document lists ${plural} you may not read`);
    const columns = lines.columns.map((c) => ({ ...c, props: this.follow(c.field, lines.object).field }));
    const rows = (await this.deps.records.list(this.ctx, m, { filter, limit: MAX_LINES })).records.map((r) => r.values);
    await this.readNames(
      columns.map((c) => c.props),
      rows,
    );
    return {
      columns: columns.map((c) => ({ label: c.label ?? c.props.label, amount: AMOUNTS.has(c.props.type) })),
      rows: rows.map((r) => columns.map((c) => this.text(c.props, r[c.props.key]))),
    };
  }
}
