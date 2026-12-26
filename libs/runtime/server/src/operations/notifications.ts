import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import { jsonb } from '@ew/platform/tenancy';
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
];

export type NotificationKind = 'approvalAssigned' | 'approvalDecided';

/** Where a notification leads in the app: Approvals with a task open, or a record. */
export interface NotificationLink {
  readonly task?: string;
  /** The Approvals tab the task is on. */
  readonly tab?: 'waiting' | 'forms';
  readonly object?: string;
  readonly record?: string;
}

export interface NotificationInput {
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly link?: NotificationLink;
}

export interface Notification extends NotificationInput {
  readonly id: string;
  readonly createdAt: string;
  readonly read: boolean;
}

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
  readonly emailWanted: (userId: string) => Promise<boolean>;
  readonly workspaceName: (tenantId: string) => Promise<string>;
  readonly mail: (to: string, subject: string, text: string) => Promise<void>;
  readonly webUrl: string;
  readonly now: () => Date;
  /** Told about a failed email; the notification is stored either way. */
  readonly onError?: (e: unknown) => void;
}

const personOf = (a: NotifiedTask['askedBy']): string | undefined =>
  a === undefined ? undefined : a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined;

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
    // The email opens the task itself, or the record a decision was about.
    const site = `${this.deps.webUrl.replace(/\/$/, '')}/w/${tenantId}`;
    const where =
      n.link?.object !== undefined && n.link.record !== undefined
        ? `${site}/o/${n.link.object}/${n.link.record}`
        : n.link?.task !== undefined
          ? `${site}/approvals?tab=${n.link.tab ?? 'waiting'}&task=${n.link.task}`
          : `${site}/approvals`;
    const workspace = await this.deps.workspaceName(tenantId);
    for (const r of recipients) {
      try {
        if (!(await this.deps.emailWanted(r.user.id))) continue;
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
