import { base32Decode, hotp, totpStep } from '@ew/platform/identity';
import type { StaffActor } from '@ew/platform/staff';
import type { FixedClock } from '@ew/shared/utils';
import type { Platform } from '../../src';

const PASS = 'a long staff passphrase';

/** Staff for tests: enrols with an authenticator and can make fresh codes. */
export class TestStaff {
  private readonly secrets = new Map<string, string>();
  constructor(
    private readonly p: Platform,
    private readonly clock: FixedClock,
  ) {}

  /** A fresh authenticator code for the person (the clock moves to the next 30 seconds). */
  code(actor: StaffActor): string {
    this.clock.advance(30_000);
    return hotp(base32Decode(this.secrets.get(actor.staff.id) ?? ''), totpStep(this.clock.now()));
  }

  async enrol(inviteToken: string): Promise<StaffActor> {
    const d = await this.p.staff.inviteDetails(inviteToken);
    this.clock.advance(30_000);
    const r = await this.p.staff.acceptInvite(inviteToken, {
      password: PASS,
      code: hotp(base32Decode(d.secret), totpStep(this.clock.now())),
    });
    this.secrets.set(r.session.staff.id, d.secret);
    return { staff: r.session.staff, ip: '10.0.0.9' };
  }

  async owner(): Promise<StaffActor> {
    return this.enrol((await this.p.staff.createFirstOwner({ email: 'owner@epochweave.test', name: 'Owner' })).inviteToken);
  }

  async invite(owner: StaffActor, email: string, roles: string[]): Promise<StaffActor> {
    const inv = await this.p.staff.invite(owner, { email, name: email.split('@')[0] ?? email, roles, reason: 'Joined the team' });
    return this.enrol(inv.inviteToken);
  }
}
