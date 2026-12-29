import { checkReason, requireCapability, type StaffActor, type StaffService } from '@ew/platform/staff';
import type { InterfaceRegistry, InterfaceVersionInfo, InterfaceVersionStatus } from '@ew/runtime/registry';

type Step = 'approve' | 'reject' | 'pull';

/** Interfaces in the operator console (ADR 0051): staff review uploads. Every step takes a reason and is logged. */
export class ConsoleInterfaces {
  constructor(private readonly deps: { readonly staff: StaffService; readonly registry: InterfaceRegistry }) {}

  queue(actor: StaffActor, status: InterfaceVersionStatus): Promise<InterfaceVersionInfo[]> {
    requireCapability(actor.staff.roles, 'interfaces.review');
    return this.deps.registry.queue(status);
  }

  async review(actor: StaffActor, step: Step, key: string, version: string, reasonInput: string): Promise<void> {
    requireCapability(actor.staff.roles, 'interfaces.review');
    const reason = checkReason(reasonInput);
    await this.deps.staff.tx(async (q) => {
      if (step === 'approve') await this.deps.registry.approve(q, actor.staff.id, key, version);
      else await this.deps.registry[step](q, actor.staff.id, key, version, reason);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: `interface.${step}`,
        targetType: 'interface',
        targetId: `${key}@${version}`,
        reason,
        ip: actor.ip ?? null,
      });
    });
  }
}
