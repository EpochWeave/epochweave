import {
  checkConnectorDefinition,
  importApiDescription,
  type ImportResult,
  type NetworkOptions,
  type TrialRun,
  type TrialSettings,
} from '@ew/platform/connections';
import { checkReason, requireCapability, type StaffActor, type StaffService } from '@ew/platform/staff';
import { parseConnectorPackage } from '@ew/runtime/module-host';
import { DomainError } from '@ew/shared/utils';
import type { ConnectorListing, ConnectorRegistry, ConnectorVersionInfo, ConnectorVersionStatus } from '../registry/connector-registry';

/**
 * Connectors in the operator console (ADR 0039): staff write, import, test and publish them, review
 * developers' uploads and set OAuth apps. Every change takes a reason and goes to the staff log;
 * pulling a published version also takes a fresh authenticator code.
 */
export class ConsoleConnectors {
  constructor(
    private readonly deps: {
      readonly staff: StaffService;
      readonly registry: ConnectorRegistry;
      /** For importing API descriptions from an address. */
      readonly network: NetworkOptions;
    },
  ) {}

  private can(actor: StaffActor): void {
    requireCapability(actor.staff.roles, 'connectors.manage');
  }

  private async write<T>(
    actor: StaffActor,
    action: string,
    target: string,
    reasonInput: string,
    fn: (q: Parameters<Parameters<StaffService['tx']>[0]>[0]) => Promise<T>,
  ): Promise<T> {
    this.can(actor);
    const reason = checkReason(reasonInput);
    const out = await this.deps.staff.tx(async (q) => {
      const r = await fn(q);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: `connector.${action}`,
        targetType: 'connector',
        targetId: target,
        reason,
        ip: actor.ip ?? null,
      });
      return r;
    });
    this.deps.registry.changed();
    return out;
  }

  list(actor: StaffActor): Promise<ConnectorListing[]> {
    this.can(actor);
    return this.deps.registry.list();
  }

  async connector(actor: StaffActor, key: string): Promise<{ versions: ConnectorVersionInfo[]; listing: ConnectorListing }> {
    this.can(actor);
    const listing = (await this.deps.registry.list()).find((c) => c.key === key);
    if (!listing) throw new DomainError('NOT_FOUND', `There is no connector ${key}`);
    return { versions: await this.deps.registry.versions(key), listing };
  }

  queue(actor: StaffActor, status: ConnectorVersionStatus): Promise<ConnectorVersionInfo[]> {
    this.can(actor);
    return this.deps.registry.queue(status);
  }

  /** Read an API description (text or an address) into a draft definition; nothing is saved. */
  async import(actor: StaffActor, source: { text: string } | { url: string }, select?: readonly string[]): Promise<ImportResult> {
    this.can(actor);
    return importApiDescription(source, { ...this.deps.network, ...(select ? { select } : {}) });
  }

  /** Every problem with a definition and where it is, without saving it. */
  check(actor: StaffActor, definition: unknown): ReturnType<typeof checkConnectorDefinition> {
    this.can(actor);
    return checkConnectorDefinition(definition);
  }

  /** A connector file: a definition, or a signed connector package (such as one EpochWeave published). */
  readFile(actor: StaffActor, text: string): unknown {
    this.can(actor);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'The file is not JSON');
    }
    if (raw !== null && typeof raw === 'object' && 'package' in raw) {
      try {
        return parseConnectorPackage(text).package.definition;
      } catch (e) {
        throw new DomainError('VALIDATION_FAILED', e instanceof Error ? e.message : String(e));
      }
    }
    return raw;
  }

  saveDraft(actor: StaffActor, definition: unknown, reason: string): Promise<ConnectorVersionInfo> {
    const target = typeof definition === 'object' && definition !== null ? String((definition as { key?: unknown }).key) : 'connector';
    return this.write(actor, 'draft', target, reason, (q) => this.deps.registry.saveDraft(q, actor.staff.id, definition));
  }

  deleteDraft(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.write(actor, 'deleteDraft', `${key}@${version}`, reason, (q) => this.deps.registry.deleteDraft(q, key, version));
  }

  /**
   * Run a version's test, or one action, against the real service with values typed now. The
   * values are not kept or logged; the result is kept on the version and the run is logged.
   */
  async test(
    actor: StaffActor,
    key: string,
    version: string,
    settings: TrialSettings,
    run: TrialRun,
  ): Promise<{ ok: boolean; detail: string; status?: number; data?: unknown }> {
    this.can(actor);
    return this.deps.staff.tx(async (q) => {
      const r = await this.deps.registry.test(q, actor.staff.id, key, version, settings, run);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'connector.test',
        targetType: 'connector',
        targetId: `${key}@${version}`,
        reason: `${run.kind === 'test' ? 'Ran the test' : `Ran ${run.action}`}: ${r.ok ? 'passed' : 'failed'}`,
        ip: actor.ip ?? null,
      });
      return r;
    });
  }

  publish(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.write(actor, 'publish', `${key}@${version}`, reason, (q) =>
      this.deps.registry.publishDraft(q, actor.staff.id, key, version),
    );
  }

  approve(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.write(actor, 'approve', `${key}@${version}`, reason, (q) => this.deps.registry.approve(q, actor.staff.id, key, version));
  }

  reject(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.write(actor, 'reject', `${key}@${version}`, reason, (q) =>
      this.deps.registry.reject(q, actor.staff.id, key, version, checkReason(reason)),
    );
  }

  async pull(actor: StaffActor, key: string, version: string, reason: string, code: string): Promise<void> {
    this.can(actor);
    await this.deps.staff.confirmCode(actor.staff.id, code);
    await this.write(actor, 'pull', `${key}@${version}`, reason, (q) =>
      this.deps.registry.pull(q, actor.staff.id, key, version, checkReason(reason)),
    );
  }

  feature(actor: StaffActor, key: string, featured: boolean, reason: string): Promise<void> {
    return this.write(actor, featured ? 'feature' : 'unfeature', key, reason, (q) => this.deps.registry.setFeatured(q, key, featured));
  }

  setOauthApp(actor: StaffActor, key: string, clientId: string, clientSecret: string | undefined, reason: string): Promise<void> {
    return this.write(actor, 'oauthApp', key, reason, (q) =>
      this.deps.registry.setOauthApp(q, actor.staff.id, key, clientId, clientSecret),
    );
  }

  removeOauthApp(actor: StaffActor, key: string, reason: string): Promise<void> {
    return this.write(actor, 'removeOauthApp', key, reason, (q) => this.deps.registry.removeOauthApp(q, key));
  }
}
