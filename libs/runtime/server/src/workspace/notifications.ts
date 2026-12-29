import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import { jsonb } from '@ew/platform/tenancy';
import type { QuietKind } from '@ew/shared/contracts';
import { uuidv7 } from '@ew/shared/utils';

/** Each person's notifications (ADR 0036), kept per workspace under row-level security. */
export const NOTIFICATION_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_notifications',
    sql: `
CREATE TABLE ew.notifications (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('approvalAssigned', 'approvalDecided')),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link jsonb,
  created_at timestamptz NOT NULL,
  read_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX notifications_person ON ew.notifications (tenant_id, user_id, created_at DESC);
ALTER TABLE ew.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.notifications
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.notifications TO ew_app;
`,
  },
  {
    // More than approvals, repeats of one thing kept as one line, and reminders sent once a day.
    id: '0002_notification_kinds',
    sql: `
ALTER TABLE ew.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE ew.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN
  ('approvalAssigned', 'approvalDecided', 'assigned', 'moved', 'shared', 'reminder', 'message', 'runFailed'));
ALTER TABLE ew.notifications ADD COLUMN group_key text, ADD COLUMN times integer NOT NULL DEFAULT 1;
CREATE INDEX notifications_group ON ew.notifications (tenant_id, user_id, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL;
CREATE TABLE ew.reminder_days (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  day date NOT NULL,
  PRIMARY KEY (tenant_id, day)
);
ALTER TABLE ew.reminder_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.reminder_days FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.reminder_days
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON ew.reminder_days TO ew_app;
`,
  },
];

export type NotificationKind = 'approvalAssigned' | 'approvalDecided' | QuietKind;

/** Where a notification leads in the app: Approvals with a task open, or a record. */
export interface NotificationLink {
  readonly task?: string;
  /** The Approvals tab the task is on. */
  readonly tab?: 'waiting' | 'forms';
  readonly object?: string;
  readonly record?: string;
  /** My work, for several records at once. */
  readonly mine?: true;
  /** A workflow run, and its workflow. */
  readonly run?: string;
  readonly workflow?: string;
}

export interface NotificationInput {
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly link?: NotificationLink;
}

/** A notification that can come again: while it is unread, the next one of its group takes its place. */
export interface GroupedInput extends NotificationInput {
  readonly group?: string;
  /** What it says once it stands for several. */
  readonly several?: (times: number) => Pick<NotificationInput, 'title' | 'body' | 'link'>;
  /** The same id is stored once, so that work done again tells nobody twice. */
  readonly idFor?: (userId: string) => string;
}

export interface Notification extends NotificationInput {
  readonly id: string;
  readonly createdAt: string;
  readonly read: boolean;
}

/** Repeats within this long are one line. */
const GROUP_MS = 3_600_000;
/** At most this many notifications are listed; older ones stay readable through their records. */
const LIST_LIMIT = 50;

export class NotificationStore {
  constructor(private readonly db: TenantDatabase) {}

  async add(tenantId: string, userIds: readonly string[], n: NotificationInput, at: Date): Promise<void> {
    if (userIds.length === 0) return;
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.notifications')
        .values(
          [...new Set(userIds)].map((user) => ({
            tenant_id: tenantId,
            id: uuidv7(),
            user_id: user,
            kind: n.kind,
            title: n.title.slice(0, 300),
            body: n.body.slice(0, 1000),
            link: n.link ? jsonb(n.link) : null,
            created_at: at,
          })),
        )
        .execute(),
    );
  }

  /**
   * Tell one person. When an unread notification of the same group is there from the last hour, it changes
   * and moves up instead of a new line for each. Returns what they are told anew: "first" is worth an email.
   */
  async tell(tenantId: string, userId: string, n: GroupedInput, at: Date): Promise<'first' | 'again' | 'known'> {
    return this.db.tx(tenantId, async (q) => {
      if (n.group !== undefined) {
        const same = await q
          .selectFrom('ew.notifications')
          .select(['id', 'times'])
          .where('user_id', '=', userId)
          .where('group_key', '=', n.group)
          .where('read_at', 'is', null)
          .where('created_at', '>', new Date(at.getTime() - GROUP_MS))
          .orderBy('created_at', 'desc')
          .limit(1)
          .forUpdate()
          .executeTakeFirst();
        if (same) {
          const times = same.times + 1;
          const now = { ...n, ...n.several?.(times) };
          await q
            .updateTable('ew.notifications')
            .set({
              times,
              title: now.title.slice(0, 300),
              body: now.body.slice(0, 1000),
              link: now.link ? jsonb(now.link) : null,
              created_at: at,
            })
            .where('id', '=', same.id)
            .execute();
          return 'again';
        }
      }
      const r = await q
        .insertInto('ew.notifications')
        .values({
          tenant_id: tenantId,
          id: n.idFor?.(userId) ?? uuidv7(),
          user_id: userId,
          kind: n.kind,
          title: n.title.slice(0, 300),
          body: n.body.slice(0, 1000),
          link: n.link ? jsonb(n.link) : null,
          created_at: at,
          group_key: n.group ?? null,
        })
        .onConflict((c) => c.columns(['tenant_id', 'id']).doNothing())
        .executeTakeFirst();
      return r.numInsertedOrUpdatedRows === 1n ? 'first' : 'known';
    });
  }

  async list(tenantId: string, userId: string): Promise<{ items: Notification[]; unread: number }> {
    return this.db.tx(tenantId, async (q) => {
      const rows = await q
        .selectFrom('ew.notifications')
        .select(['id', 'kind', 'title', 'body', 'link', 'created_at', 'read_at'])
        .where('user_id', '=', userId)
        .orderBy('created_at', 'desc')
        .limit(LIST_LIMIT)
        .execute();
      const unread = await q
        .selectFrom('ew.notifications')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('user_id', '=', userId)
        .where('read_at', 'is', null)
        .executeTakeFirst();
      return {
        items: rows.map((r) => ({
          id: r.id,
          kind: r.kind as NotificationKind,
          title: r.title,
          body: r.body,
          ...(r.link ? { link: r.link as NotificationLink } : {}),
          createdAt: new Date(r.created_at).toISOString(),
          read: r.read_at !== null,
        })),
        unread: Number(unread?.n ?? 0),
      };
    });
  }

  /** Mark some (or, with none given, all) of a person's notifications read. */
  async markRead(tenantId: string, userId: string, ids: readonly string[] | undefined, at: Date): Promise<number> {
    if (ids?.length === 0) return 0;
    const r = await this.db.tx(tenantId, (q) => {
      let update = q.updateTable('ew.notifications').set({ read_at: at }).where('user_id', '=', userId).where('read_at', 'is', null);
      if (ids !== undefined) update = update.where('id', 'in', [...ids]);
      return update.executeTakeFirst();
    });
    return Number(r.numUpdatedRows);
  }
}

/** What the notifier needs to know about a task (the workflow engine's task view). */
export interface NotifiedTask {
  readonly id: string;
  readonly kind: 'approval' | 'form';
  readonly title: string;
  readonly roles: readonly string[];
  readonly users: readonly string[];
  readonly result?: Record<string, unknown>;
  readonly workflow: { readonly name: string };
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
  readonly askedBy?: { readonly type: string; readonly id?: string; readonly onBehalfOf?: string };
  readonly decidedBy?: { readonly type: string; readonly id?: string; readonly onBehalfOf?: string };
}

export interface NotifierDeps {
  readonly store: NotificationStore;
  readonly members: (tenantId: string) => Promise<readonly { user: { id: string; email: string; displayName: string }; role: string }[]>;
  /** Whether to email someone, and which kinds they turned off. */
  readonly wishes: (userId: string) => Promise<{ readonly notifyByEmail: boolean; readonly quiet: readonly QuietKind[] }>;
  readonly workspaceName: (tenantId: string) => Promise<string>;
  readonly mail: (to: string, subject: string, text: string) => Promise<void>;
  readonly webUrl: string;
  readonly now: () => Date;
  /** Told about a failed email; the notification is stored either way. */
  readonly onError?: (e: unknown) => void;
}

const personOf = (a: NotifiedTask['askedBy']): string | undefined =>
  a?.type === 'user' ? a.id : a?.type === 'agent' && !(a.id?.startsWith('public:') ?? false) ? a.onBehalfOf : undefined;

/**
 * Turns task changes into notifications (ADR 0036): stored for each person it concerns, and emailed
 * to those who want email. Only members are told: the step's people and the holders of its roles.
 */
export class Notifier {
  constructor(private readonly deps: NotifierDeps) {}

  async assigned(tenantId: string, task: NotifiedTask): Promise<void> {
    const members = await this.deps.members(tenantId);
    const asker = personOf(task.askedBy);
    const recipients = members
      .filter((m) => task.users.includes(m.user.id) || task.roles.includes(m.role))
      .filter((m) => m.user.id !== asker);
    const askerName = members.find((m) => m.user.id === asker)?.user.displayName;
    // Step titles are written as what to do ("Approve a purchase"); the record says which one.
    const title = task.about ? `${task.title}: ${task.about.label}` : task.title;
    const body = `${askerName ? `Asked by ${askerName} in` : 'From'} ${task.workflow.name}`;
    const link = { task: task.id, tab: task.kind === 'form' ? ('forms' as const) : ('waiting' as const) };
    await this.send(tenantId, recipients, { kind: 'approvalAssigned', title, body, link });
  }

  async decided(tenantId: string, task: NotifiedTask): Promise<void> {
    const asker = personOf(task.askedBy);
    const decider = personOf(task.decidedBy);
    if (asker === undefined || asker === decider) return;
    const members = await this.deps.members(tenantId);
    const recipient = members.filter((m) => m.user.id === asker);
    const by = members.find((m) => m.user.id === decider)?.user.displayName ?? 'Someone';
    const decision = task.result?.['decision'];
    const verb = task.kind === 'form' ? 'filled in' : decision === 'rejected' ? 'rejected' : 'approved';
    const comment = typeof task.result?.['comment'] === 'string' && task.result['comment'] !== '' ? `: “${task.result['comment']}”` : '';
    await this.send(tenantId, recipient, {
      kind: 'approvalDecided',
      title: `${by} ${verb} ${task.about ? `${task.title}: ${task.about.label}` : task.title}`,
      body: `${task.workflow.name}${comment}`,
      link: task.about ? { object: task.about.object, record: task.about.id } : { task: task.id },
    });
  }

  /** Tell people of one thing, those of them who want to hear about its kind. */
  async tell(tenantId: string, userIds: readonly string[], n: GroupedInput): Promise<void> {
    if (userIds.length === 0) return;
    const members = await this.deps.members(tenantId);
    const mails: { user: { id: string; email: string; displayName: string } }[] = [];
    for (const m of members.filter((x) => userIds.includes(x.user.id))) {
      const wishes = await this.deps.wishes(m.user.id);
      if (wishes.quiet.some((k) => k === n.kind)) continue;
      const told = await this.deps.store.tell(tenantId, m.user.id, n, this.deps.now());
      if (told === 'first' && wishes.notifyByEmail) mails.push(m);
    }
    await this.mail(tenantId, mails, n);
  }

  /** A workflow stopped with an error. While nobody looks, more failures of it are counted on the same line. */
  async runFailed(
    tenantId: string,
    to: readonly string[],
    run: { id: string; workflow: string; name: string; error: string },
  ): Promise<void> {
    const link = { run: run.id, workflow: run.workflow };
    await this.tell(tenantId, to, {
      kind: 'runFailed',
      title: `${run.name} stopped with an error`,
      body: run.error,
      link,
      group: `runFailed:${run.workflow}`,
      several: (n) => ({ title: `${run.name} stopped with an error ${String(n)} times`, body: `Last: ${run.error}`, link }),
    });
  }

  private async send(
    tenantId: string,
    recipients: readonly { user: { id: string; email: string; displayName: string } }[],
    n: NotificationInput,
  ): Promise<void> {
    if (recipients.length === 0) return;
    await this.deps.store.add(
      tenantId,
      recipients.map((r) => r.user.id),
      n,
      this.deps.now(),
    );
    const wanted: (typeof recipients)[number][] = [];
    for (const r of recipients) if ((await this.deps.wishes(r.user.id)).notifyByEmail) wanted.push(r);
    await this.mail(tenantId, wanted, n);
  }

  /** The email opens what the notification is about. */
  private async mail(
    tenantId: string,
    recipients: readonly { user: { id: string; email: string; displayName: string } }[],
    n: NotificationInput,
  ): Promise<void> {
    if (recipients.length === 0) return;
    const where = `${this.deps.webUrl.replace(/\/$/, '')}/w/${tenantId}${pathOf(n.link)}`;
    const workspace = await this.deps.workspaceName(tenantId);
    for (const r of recipients) {
      try {
        await this.deps.mail(
          r.user.email,
          n.title,
          `Hello ${r.user.displayName},\n\n${n.title}\n${n.body}\n\nOpen it in ${workspace}: ${where}\n\nYou can turn these emails off in your profile.\n`,
        );
      } catch (e) {
        this.deps.onError?.(e);
      }
    }
  }
}

function pathOf(l: NotificationLink | undefined): string {
  if (l?.object !== undefined && l.record !== undefined) return `/o/${l.object}/${l.record}`;
  if (l?.mine === true) return '/mine';
  if (l?.run !== undefined && l.workflow !== undefined) return `/workflows/${l.workflow}?run=${l.run}`;
  if (l?.task !== undefined) return `/approvals?tab=${l.tab ?? 'waiting'}&task=${l.task}`;
  return '';
}
