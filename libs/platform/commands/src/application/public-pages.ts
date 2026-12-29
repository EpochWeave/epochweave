import { randomInt } from 'node:crypto';
import { z } from 'zod';
import {
  askedIn,
  fieldText,
  formProblems,
  interfaceContent,
  interfaceRows,
  keptFrom,
  publicActor,
  screenPropsSchema,
  type FieldProps,
  type InterfaceSource,
  type PublicPage,
  type ScreenProps,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';
import type { Access } from '@ew/platform/authz';
import type { ObjectModel, RecordJson } from '@ew/platform/data';
import { DomainError, isDomainError, isoDateInZone, uuidv7, type Clock } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandAccess, type CommandContext } from '../domain/command';
import { sendFromInterface, type InterfaceSendDeps, type InterfaceSent } from './interface-send';
import { PublicAccess, type PageRights } from './public-access';
import { seenModels } from './seen';

/** A page as it was published: visitors get this one until someone publishes again. */
export interface PublishedPage {
  readonly tenantId: string;
  readonly id: string;
  readonly screen: string;
  readonly address: string;
  readonly props: ScreenProps;
  readonly publishedBy: string;
  readonly publishedAt: string;
  readonly received: number;
}

export interface PublicPageStore {
  /** The page at an address, in whichever workspace. */
  at(address: string): Promise<PublishedPage | undefined>;
  list(tenantId: string): Promise<PublishedPage[]>;
  save(page: PublishedPage): Promise<void>;
  remove(tenantId: string, screen: string): Promise<boolean>;
  count(tenantId: string, id: string): Promise<void>;
}

export interface PublicPagesDeps extends InterfaceSendDeps {
  readonly store: PublicPageStore;
  readonly clock: Clock;
  readonly access: (tenantId: string, userId: string) => Access;
  readonly settings: (tenantId: string) => Promise<WorkspaceSettingsDoc>;
  readonly logo: (tenantId: string) => Promise<string | null>;
  readonly closed: (tenantId: string) => Promise<boolean>;
  readonly nameOf: (tenantId: string, userId: string) => Promise<string | undefined>;
  readonly webUrl: string;
}

const MOST_ROWS = 500;
/** Letters and digits nobody mixes up when they read an address aloud. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

const notOpen = (): DomainError => new DomainError('NOT_FOUND', 'This page is not open');

/** An address to share: the page's name, and enough chance that others cannot be guessed from it. */
function newAddress(name: string): string {
  const words = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const chance = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  return `${words || 'page'}-${chance}`;
}

/** What the page's visitors may do, and nothing else. */
function rightsOf(props: ScreenProps): PageRights {
  if (props.form) return { read: [], create: [props.form.object], update: [] };
  const use = props.interface;
  if (!use) return { read: [], create: [], update: [] };
  const changes = use.rules.some((r) => r.on === 'sent' && (r.do === 'set' || r.do === 'reduce'));
  return {
    read: [use.object],
    create: [use.saves?.object, use.saves?.lines?.object].filter((o) => o !== undefined),
    update: changes ? [use.object] : [],
  };
}

/**
 * Screens that anybody may open without signing in (ADR 0056): a form, or a screen drawn by an interface. A
 * visitor is given only what the page shows, and can only send what it asks for. All of it is done with the
 * rights of whoever published the page, narrowed to what the page is for; when they lose them, it closes.
 */
export class PublicPages {
  constructor(private readonly deps: PublicPagesDeps) {}

  // ---------------------------------------------------------------- for visitors

  async open(address: string): Promise<PublicPage> {
    const page = await this.page(address);
    const settings = await this.deps.settings(page.tenantId);
    const { ctx, inner, models } = await this.standing(page);
    const shared = {
      name: page.props.name,
      client: {
        name: settings.business.tradingName ?? settings.name,
        logo: await this.deps.logo(page.tenantId),
        branding: { palette: settings.branding.palette, ...(settings.branding.accent ? { accent: settings.branding.accent } : {}) },
      },
      formats: {
        dateFormat: settings.locale.dateFormat,
        timeFormat: settings.locale.timeFormat,
        numberFormat: settings.locale.numberFormat,
      },
      timeZone: settings.locale.timeZone,
    };
    const { form, interface: use } = page.props;
    if (form) {
      if (!(await ctx.access.canCreate(form.object))) throw notOpen();
      const { intro, button, thanks } = form;
      return {
        ...shared,
        kind: 'form',
        form: {
          ...(intro !== undefined ? { intro } : {}),
          ...(button !== undefined ? { button } : {}),
          ...(thanks !== undefined ? { thanks } : {}),
          fields: askedIn(form, (o) => models.get(o)?.fields ?? [], settings.locale.baseCurrency),
        },
      };
    }
    if (!use || !(await inner.readScope(use.object)).all) throw notOpen();
    const { manifest } = await this.deps.interfaces.load(use.key, use.version);
    const source = sourceOf(models, settings);
    const today = isoDateInZone(this.deps.clock.now(), settings.locale.timeZone);
    const kept = keptFrom(source, manifest, use);
    const reader: CommandContext = { ...ctx, access: inner };
    const records = await this.records(reader, use.object);
    const others = kept
      ? await this.records(reader, kept.object, kept.day !== undefined ? [{ field: kept.day, op: 'gte', value: today }] : undefined)
      : [];
    const about = models.get(use.object)?.object;
    return {
      ...shared,
      kind: 'interface',
      manifest: { key: manifest.key, version: manifest.version, name: manifest.name },
      content: interfaceContent(source, manifest, use, {
        client: settings.name,
        about,
        records,
        kept: others,
        currency: settings.locale.baseCurrency,
        today,
      }),
    };
  }

  /** Links to the pictures the page shows, by photo; those of records it does not show are left out. */
  async pictures(address: string, records: readonly string[]): Promise<Readonly<Record<string, unknown>>> {
    const page = await this.page(address);
    const use = page.props.interface;
    if (!use) return {};
    const { manifest } = await this.deps.interfaces.load(use.key, use.version);
    const { ctx, inner, models } = await this.standing(page);
    const reader: CommandContext = { ...ctx, access: inner };
    const asked = await this.records(reader, use.object, [{ field: 'id', op: 'in', value: records.slice(0, 100) }]);
    const rows = interfaceRows(sourceOf(models, await this.deps.settings(page.tenantId)), manifest, use, asked);
    const shown = new Set(
      rows.flatMap((r) =>
        Object.entries(r.cells).flatMap(([k, v]) => (manifest.needs[k]?.type === 'photos' && Array.isArray(v) ? (v as string[]) : [])),
      ),
    );
    if (shown.size === 0) return {};
    const { files } = (await this.deps.execute(reader, 'files.links', { object: use.object, records: rows.map((r) => r.id) })) as {
      files: Record<string, unknown>;
    };
    return Object.fromEntries(Object.entries(files).filter(([id]) => shown.has(id)));
  }

  /** Save what a form's visitor filled in. The same id is saved once. */
  async submit(address: string, id: string, values: Readonly<Record<string, unknown>>): Promise<{ sent: true }> {
    const page = await this.page(address);
    const { form } = page.props;
    if (!form) throw notOpen();
    const { ctx, models } = await this.standing(page);
    const asked = askedIn(form, (o) => models.get(o)?.fields ?? [], (await this.deps.settings(page.tenantId)).locale.baseCurrency);
    if (Object.keys(values).some((k) => !asked.some((a) => a.key === k)))
      throw new DomainError('VALIDATION_FAILED', 'This form changed while it was open. Open it again.');
    const empty = asked.find((a) => a.required && isEmpty(values[a.key]));
    if (empty) throw new DomainError('VALIDATION_FAILED', `${empty.label}: fill this in`, { field: empty.key });
    if (asked.every((x) => isEmpty(values[x.key]) || values[x.key] === false))
      throw new DomainError('VALIDATION_FAILED', 'Fill in at least one answer');
    await this.keep(page, () =>
      this.deps.execute(ctx, 'records.create', { object: form.object, id, values: { ...values, ...form.preset } }),
    );
    return { sent: true };
  }

  /** Save what was sent from an interface, by the same rules as for someone signed in. */
  async send(address: string, sent: Omit<InterfaceSent, 'screen'>): Promise<{ sent: true; total: number }> {
    const page = await this.page(address);
    const use = page.props.interface;
    if (!use) throw notOpen();
    const { ctx } = await this.standing(page);
    let total = sent.total ?? 0;
    await this.keep(page, async () => {
      ({ total } = await sendFromInterface(this.deps, ctx, { ...sent, screen: page.screen }, use));
    });
    return { sent: true, total };
  }

  private async keep(page: PublishedPage, save: () => Promise<unknown>): Promise<void> {
    try {
      await save();
    } catch (e) {
      // Sent twice, by a slow connection or two presses: it was kept the first time.
      if (isDomainError(e) && e.code === 'CONFLICT' && e.details['reason'] === 'id') return;
      // What a visitor may not do is the workspace's to settle; they are not told of roles.
      if (isDomainError(e) && e.code === 'FORBIDDEN') throw notOpen();
      throw e;
    }
    await this.deps.store.count(page.tenantId, page.id);
  }

  private async page(address: string): Promise<PublishedPage> {
    const page = await this.deps.store.at(address);
    if (!page || (await this.deps.closed(page.tenantId))) throw notOpen();
    return page;
  }

  private async standing(
    page: PublishedPage,
  ): Promise<{ ctx: CommandContext; inner: CommandAccess; models: ReadonlyMap<string, ObjectModel> }> {
    const inner = this.deps.access(page.tenantId, page.publishedBy);
    const access = new PublicAccess(inner, rightsOf(page.props));
    const ctx: CommandContext = { tenantId: page.tenantId, actor: publicActor(page.id, page.publishedBy), access };
    return { ctx, inner, models: await seenModels(ctx, await this.deps.models(page.tenantId)) };
  }

  private async records(ctx: CommandContext, object: string, filter?: readonly unknown[]): Promise<RecordJson[]> {
    const page = (await this.deps.execute(ctx, 'records.list', { object, limit: MOST_ROWS, ...(filter ? { filter } : {}) })) as {
      records: RecordJson[];
    };
    return page.records;
  }

  // ---------------------------------------------------------------- for the workspace

  commands(): AnyCommand[] {
    const screen = z.string().regex(/^screen:[a-zA-Z0-9._-]{3,160}$/);
    return [
      defineCommand({
        name: 'publicPages.list',
        title: 'Public pages',
        description:
          'Screens anybody may open without signing in: their address, who published them, how much was sent from each, and whether the screen changed since.',
        requires: 'member',
        readOnly: true,
        ai: true,
        surfaces: { ui: 'Builder > Forms and public pages', ai: true },
        input: z.object({}),
        handler: async (ctx) => {
          const live = await this.screens(ctx.tenantId);
          return Promise.all(
            (await this.deps.store.list(ctx.tenantId)).map(async (p) => ({
              screen: p.screen,
              name: p.props.name,
              url: `${this.deps.webUrl.replace(/\/$/, '')}/p/${p.address}`,
              publishedAt: p.publishedAt,
              publishedBy: (await this.deps.nameOf(ctx.tenantId, p.publishedBy)) ?? null,
              received: p.received,
              changed: JSON.stringify(live.get(p.screen)) !== JSON.stringify(p.props),
            })),
          );
        },
      }),
      defineCommand({
        name: 'publicPages.publish',
        title: 'Publish a page',
        description:
          'Let anybody with the address open a form or an interface screen without signing in, as it is now. Later changes to the screen stay inside until it is published again. Visitors act with your rights, narrowed to what the page is for.',
        requires: 'manageMetadata',
        readOnly: false,
        ai: false,
        surfaces: { ui: 'Form or interface screen > Public page', ai: false },
        input: z.object({ screen }),
        handler: async (ctx, i) => {
          if (ctx.actor.type !== 'user') throw new DomainError('FORBIDDEN', 'Only a person can publish a page');
          const props = (await this.screens(ctx.tenantId)).get(i.screen);
          if (!props) throw new DomainError('NOT_FOUND', 'This workspace has no such screen');
          if (!props.form && !props.interface)
            throw new DomainError('VALIDATION_FAILED', 'Only a form or an interface screen can be published');
          await this.checkRights(ctx, props);
          const old = (await this.deps.store.list(ctx.tenantId)).find((p) => p.screen === i.screen);
          const page: PublishedPage = {
            tenantId: ctx.tenantId,
            id: old?.id ?? uuidv7(),
            screen: i.screen,
            address: old?.address ?? newAddress(props.name),
            props,
            publishedBy: ctx.actor.id,
            publishedAt: this.deps.clock.now().toISOString(),
            received: old?.received ?? 0,
          };
          await this.deps.store.save(page);
          return { url: `${this.deps.webUrl.replace(/\/$/, '')}/p/${page.address}` };
        },
      }),
      defineCommand({
        name: 'publicPages.close',
        title: 'Close a public page',
        description: 'Stop a page from opening for anybody who is not signed in. Its address never works again.',
        requires: 'manageMetadata',
        readOnly: false,
        ai: false,
        surfaces: { ui: 'Form or interface screen > Public page', ai: false },
        input: z.object({ screen }),
        handler: async (ctx, i) => ({ closed: await this.deps.store.remove(ctx.tenantId, i.screen) }),
      }),
    ];
  }

  private async screens(tenantId: string): Promise<Map<string, ScreenProps>> {
    const { components } = await this.deps.pipeline.resolved(tenantId);
    return new Map(
      components.flatMap((c) => {
        const p = c.type === 'screen' ? screenPropsSchema.safeParse(c.props) : undefined;
        return p?.success === true ? [[c.id, p.data] as const] : [];
      }),
    );
  }

  /** Nobody opens to the public what they may not do themselves. */
  private async checkRights(ctx: CommandContext, props: ScreenProps): Promise<void> {
    const models = await seenModels(ctx, await this.deps.models(ctx.tenantId));
    const rights = rightsOf(props);
    const label = (o: string): string => models.get(o)?.object.labelPlural.toLowerCase() ?? o;
    for (const o of rights.create)
      if (!(await ctx.access.canCreate(o)))
        throw new DomainError('FORBIDDEN', `Your role does not add ${label(o)}, so this page could not either`);
    for (const o of rights.read)
      if (!(await ctx.access.readScope(o)).all)
        throw new DomainError('FORBIDDEN', `Your role does not see all ${label(o)}, so this page could not show them`);
    const fieldsOf = (o: string): readonly FieldProps[] => models.get(o)?.fields ?? [];
    const problems = props.form ? formProblems(props.form, fieldsOf) : [];
    if (problems.length > 0) throw new DomainError('VALIDATION_FAILED', problems.join('; '), { problems });
  }
}

const isEmpty = (v: unknown): boolean =>
  v === undefined ||
  v === null ||
  v === '' ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && 'amount' in v && v.amount === '');

function sourceOf(models: ReadonlyMap<string, ObjectModel>, settings: WorkspaceSettingsDoc): InterfaceSource {
  return {
    field: (object, key) => models.get(object)?.fields.find((f) => f.key === key),
    say: (f, v) => fieldText(f, v, { formats: settings.locale, timeZone: settings.locale.timeZone, relationTitle: () => '' }),
  };
}
