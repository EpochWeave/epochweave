import type { ReadScope, RecordRef } from '@ew/platform/authz';
import { DomainError } from '@ew/shared/utils';
import type { CommandAccess } from '../domain/command';

/** The objects a public page is about, by what it does with them. */
export interface PageRights {
  readonly read: readonly string[];
  readonly create: readonly string[];
  readonly update: readonly string[];
}

/**
 * What a visitor of a public page may do: the few things the page is for, and only while whoever published it
 * may do them. Everything else is refused, whatever is asked.
 */
export class PublicAccess implements CommandAccess {
  constructor(
    private readonly publisher: CommandAccess,
    private readonly rights: PageRights,
  ) {}

  can(): Promise<boolean> {
    return Promise.resolve(false);
  }

  assertCan(): Promise<void> {
    return Promise.reject(refused());
  }

  async canCreate(object: string): Promise<boolean> {
    return this.rights.create.includes(object) && (await this.publisher.canCreate(object));
  }

  async assertCanCreate(object: string): Promise<void> {
    if (!(await this.canCreate(object))) throw refused();
  }

  async canRecord(object: string, rec: RecordRef, action: 'read' | 'update' | 'delete'): Promise<boolean> {
    const allowed = action === 'read' ? this.rights.read : action === 'update' ? this.rights.update : [];
    return allowed.includes(object) && (await this.publisher.canRecord(object, rec, action));
  }

  async assertRecord(object: string, rec: RecordRef, action: 'read' | 'update' | 'delete'): Promise<void> {
    if (!(await this.canRecord(object, rec, action))) throw refused();
  }

  /** Lists are read for the page by the platform, never by its visitors. */
  readScope(): Promise<ReadScope> {
    return Promise.resolve({ all: false, ids: [] });
  }

  hiddenFields(object: string): Promise<ReadonlySet<string>> {
    return this.publisher.hiddenFields(object);
  }

  share(): Promise<void> {
    return Promise.reject(refused());
  }

  unshare(): Promise<void> {
    return Promise.reject(refused());
  }

  shares(): Promise<[]> {
    return Promise.resolve([]);
  }

  holdsRole(): Promise<boolean> {
    return Promise.resolve(false);
  }

  holdsAnyRole(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

const refused = (): DomainError => new DomainError('FORBIDDEN', 'This page does not do that');
