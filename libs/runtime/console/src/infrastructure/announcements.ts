import type { Migration, Query, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isUuid, uuidv7 } from '@ew/shared/utils';

/** Notices staff show to every signed-in customer, such as planned maintenance (ADR 0034). */
export const ANNOUNCEMENT_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_announcements',
    sql: `
CREATE TABLE ew.announcements (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  body text NOT NULL CHECK (length(body) <= 1000),
  tone text NOT NULL CHECK (tone IN ('info', 'attention')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  created_by uuid NOT NULL REFERENCES ew.staff(id),
  created_at timestamptz NOT NULL,
  ended_at timestamptz,
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX announcements_live ON ew.announcements (starts_at) WHERE ended_at IS NULL;
`,
  },
];

export type AnnouncementTone = 'info' | 'attention';

export interface Announcement {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tone: AnnouncementTone;
  readonly startsAt: string;
  readonly endsAt: string | null;
}

export interface AnnouncementRecord extends Announcement {
  readonly createdBy: string;
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly state: 'scheduled' | 'showing' | 'over';
}

export interface AnnouncementInput {
  readonly title: string;
  readonly body: string;
  readonly tone: AnnouncementTone;
  readonly startsAt?: string;
  readonly endsAt?: string | null;
}

const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

export class Announcements {
  constructor(private readonly db: TenantDatabase) {}

  /** What customers see now, newest first. */
  async live(now: Date): Promise<Announcement[]> {
    const rows = await this.db.systemDb
      .selectFrom('ew.announcements')
      .select(['id', 'title', 'body', 'tone', 'starts_at', 'ends_at'])
      .where('ended_at', 'is', null)
      .where('starts_at', '<=', now)
      .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', now)]))
      .orderBy('starts_at', 'desc')
      .limit(5)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      tone: r.tone as AnnouncementTone,
      startsAt: new Date(r.starts_at).toISOString(),
      endsAt: iso(r.ends_at),
    }));
  }

  async all(now: Date): Promise<AnnouncementRecord[]> {
    const rows = await this.db.systemDb
      .selectFrom('ew.announcements as a')
      .innerJoin('ew.staff as s', 's.id', 'a.created_by')
      .selectAll('a')
      .select('s.name')
      .orderBy('a.starts_at', 'desc')
      .limit(200)
      .execute();
    return rows.map((r) => {
      const over = r.ended_at !== null || (r.ends_at !== null && new Date(r.ends_at) <= now);
      return {
        id: r.id,
        title: r.title,
        body: r.body,
        tone: r.tone as AnnouncementTone,
        startsAt: new Date(r.starts_at).toISOString(),
        endsAt: iso(r.ends_at),
        createdBy: r.name,
        createdAt: new Date(r.created_at).toISOString(),
        endedAt: iso(r.ended_at),
        state: over ? 'over' : new Date(r.starts_at) > now ? 'scheduled' : 'showing',
      };
    });
  }

  async create(q: Query, input: AnnouncementInput, staffId: string, now: Date): Promise<string> {
    const title = input.title.trim();
    const body = input.body.trim();
    if (title.length < 3 || title.length > 120)
      throw new DomainError('VALIDATION_FAILED', 'Give a title of 3 to 120 characters', { field: 'title' });
    if (body.length > 1000) throw new DomainError('VALIDATION_FAILED', 'Keep the message under 1,000 characters', { field: 'body' });
    const startsAt = input.startsAt ? new Date(input.startsAt) : now;
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (Number.isNaN(startsAt.getTime()) || (endsAt !== null && Number.isNaN(endsAt.getTime())))
      throw new DomainError('VALIDATION_FAILED', 'Give dates and times like 2027-01-05T18:00:00Z', { field: 'startsAt' });
    if (endsAt !== null && endsAt <= startsAt)
      throw new DomainError('VALIDATION_FAILED', 'The end must come after the start', { field: 'endsAt' });
    const id = uuidv7();
    await q
      .insertInto('ew.announcements')
      .values({ id, title, body, tone: input.tone, starts_at: startsAt, ends_at: endsAt, created_by: staffId, created_at: now })
      .execute();
    return id;
  }

  async end(q: Query, id: string, now: Date): Promise<void> {
    if (!isUuid(id)) throw new DomainError('NOT_FOUND', 'No such announcement');
    const r = await q
      .updateTable('ew.announcements')
      .set({ ended_at: now })
      .where('id', '=', id)
      .where('ended_at', 'is', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('NOT_FOUND', 'No such announcement, or it has ended already');
  }
}
