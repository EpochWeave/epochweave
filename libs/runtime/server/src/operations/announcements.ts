import type { PoolClient } from 'pg';
import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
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

interface Row {
  id: string;
  title: string;
  body: string;
  tone: AnnouncementTone;
  starts_at: Date;
  ends_at: Date | null;
  created_at: Date;
  ended_at: Date | null;
  name: string;
}

const iso = (d: Date | null): string | null => (d === null ? null : new Date(d).toISOString());

export class Announcements {
  constructor(private readonly db: TenantDatabase) {}

  /** What customers see now, newest first. */
  async live(now: Date): Promise<Announcement[]> {
    const rows = (
      await this.db.owner.query<Row>(
        `SELECT id, title, body, tone, starts_at, ends_at FROM ew.announcements
         WHERE ended_at IS NULL AND starts_at <= $1 AND (ends_at IS NULL OR ends_at > $1) ORDER BY starts_at DESC LIMIT 5`,
        [now.toISOString()],
      )
    ).rows;
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      tone: r.tone,
      startsAt: new Date(r.starts_at).toISOString(),
      endsAt: iso(r.ends_at),
    }));
  }

  async all(now: Date): Promise<AnnouncementRecord[]> {
    const rows = (
      await this.db.owner.query<Row>(
        'SELECT a.*, s.name FROM ew.announcements a JOIN ew.staff s ON s.id = a.created_by ORDER BY a.starts_at DESC LIMIT 200',
      )
    ).rows;
    return rows.map((r) => {
      const over = r.ended_at !== null || (r.ends_at !== null && new Date(r.ends_at) <= now);
      return {
        id: r.id,
        title: r.title,
        body: r.body,
        tone: r.tone,
        startsAt: new Date(r.starts_at).toISOString(),
        endsAt: iso(r.ends_at),
        createdBy: r.name,
        createdAt: new Date(r.created_at).toISOString(),
        endedAt: iso(r.ended_at),
        state: over ? 'over' : new Date(r.starts_at) > now ? 'scheduled' : 'showing',
      };
    });
  }

  async create(c: PoolClient, input: AnnouncementInput, staffId: string, now: Date): Promise<string> {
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
    await c.query(
      'INSERT INTO ew.announcements (id, title, body, tone, starts_at, ends_at, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, title, body, input.tone, startsAt.toISOString(), endsAt?.toISOString() ?? null, staffId, now.toISOString()],
    );
    return id;
  }

  async end(c: PoolClient, id: string, now: Date): Promise<void> {
    if (!isUuid(id)) throw new DomainError('NOT_FOUND', 'No such announcement');
    const r = await c.query('UPDATE ew.announcements SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL', [id, now.toISOString()]);
    if ((r.rowCount ?? 0) === 0) throw new DomainError('NOT_FOUND', 'No such announcement, or it has ended already');
  }
}
