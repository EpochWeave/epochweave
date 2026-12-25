import { checkReason, requireCapability, type StaffActor, type StaffService } from '@ew/platform/staff';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isUuid, type Clock } from '@ew/shared/utils';
import type { AnnouncementInput, AnnouncementRecord, Announcements } from '../operations/announcements';
import { platformHealth, type PlatformHealth } from '../operations/health';
import { isSwitchKey, type PlatformSwitches, type SwitchState } from '../operations/switches';

export interface PlatformOpsDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly staff: Pick<StaffService, 'tx' | 'record' | 'confirmCode'>;
  readonly switches: PlatformSwitches;
  readonly announcements: Announcements;
}

/** Platform switches, announcements and health in the operator console (ADR 0034). */
export class PlatformOperations {
  constructor(private readonly deps: PlatformOpsDeps) {}

  private now(): Date {
    return this.deps.clock.now();
  }

  async switches(actor: StaffActor): Promise<SwitchState[]> {
    requireCapability(actor.staff.roles, 'health.read');
    return this.deps.switches.list();
  }

  /** Turning a switch off for everyone asks for a fresh code; turning it back on does not. */
  async setSwitch(actor: StaffActor, key: string, enabled: boolean, reasonInput: string, code?: string): Promise<SwitchState[]> {
    requireCapability(actor.staff.roles, 'platform.switches');
    const reason = checkReason(reasonInput);
    if (!isSwitchKey(key)) throw new DomainError('NOT_FOUND', 'No such switch');
    if (!enabled) await this.deps.staff.confirmCode(actor.staff.id, code ?? '');
    await this.deps.staff.tx(async (q, c) => {
      await this.deps.switches.set(c, key, enabled, actor.staff.id, this.now());
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: enabled ? 'switch.on' : 'switch.off',
        targetType: 'switch',
        targetId: key,
        reason,
        ip: actor.ip ?? null,
      });
    });
    return this.deps.switches.list();
  }

  async setWorkspaceSwitch(
    actor: StaffActor,
    tenantId: string,
    key: string,
    enabled: boolean | null,
    reasonInput: string,
  ): Promise<SwitchState[]> {
    requireCapability(actor.staff.roles, 'platform.switches');
    const reason = checkReason(reasonInput);
    if (!isSwitchKey(key)) throw new DomainError('NOT_FOUND', 'No such switch');
    if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
    await this.deps.staff.tx(async (q, c) => {
      await this.deps.switches.setForWorkspace(c, tenantId, key, enabled, actor.staff.id, this.now());
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: enabled === null ? 'switch.workspaceDefault' : enabled ? 'switch.workspaceOn' : 'switch.workspaceOff',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason,
        detail: { switch: key },
        ip: actor.ip ?? null,
      });
    });
    return this.deps.switches.list();
  }

  async announcements(actor: StaffActor): Promise<AnnouncementRecord[]> {
    requireCapability(actor.staff.roles, 'health.read');
    return this.deps.announcements.all(this.now());
  }

  async announce(actor: StaffActor, input: AnnouncementInput & { reason: string }): Promise<AnnouncementRecord[]> {
    requireCapability(actor.staff.roles, 'announcements.manage');
    const reason = checkReason(input.reason);
    await this.deps.staff.tx(async (q, c) => {
      const id = await this.deps.announcements.create(c, input, actor.staff.id, this.now());
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'announcement.create',
        targetType: 'announcement',
        targetId: id,
        reason,
        detail: { title: input.title.trim(), tone: input.tone },
        ip: actor.ip ?? null,
      });
    });
    return this.deps.announcements.all(this.now());
  }

  async endAnnouncement(actor: StaffActor, id: string, reasonInput: string): Promise<AnnouncementRecord[]> {
    requireCapability(actor.staff.roles, 'announcements.manage');
    const reason = checkReason(reasonInput);
    await this.deps.staff.tx(async (q, c) => {
      await this.deps.announcements.end(c, id, this.now());
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'announcement.end',
        targetType: 'announcement',
        targetId: id,
        reason,
        ip: actor.ip ?? null,
      });
    });
    return this.deps.announcements.all(this.now());
  }

  async health(actor: StaffActor): Promise<PlatformHealth> {
    requireCapability(actor.staff.roles, 'health.read');
    return platformHealth(this.deps.db, this.now());
  }
}
